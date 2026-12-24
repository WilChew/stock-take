/**
 * 多门店盘点（Stock Take）Google Apps Script 后端
 *
 * 部署 / 更新方法：
 * 1. 打开你的 Google Sheets 文件 -> 菜单栏「扩展程序」->「Apps Script」
 * 2. 将本文件全部内容粘贴进 Code.gs 并保存
 * 3. 首次部署：点击右上角「部署」->「新建部署」-> 选择类型「Web 应用」
 *    - 执行身份：我（Me）
 *    - 谁可以访问：所有人（Anyone）
 * 4. 后续更新代码：点击「部署」->「管理部署」-> 编辑（铅笔图标）-> 版本选择「新版本」-> 部署（URL 保持不变）
 */

// 写入表头定义（顺序与前端提交字段对应）
const HEADERS = ['Timestamp', 'Branch', 'Round', 'Barcode', 'BIN', 'UOM', 'Quantity', 'InputMethod'];

// 按分行保存当前 Round 的设置表（存储在主 Spreadsheet 中）
const SETTINGS_SHEET_NAME = '_BranchSettings';
const SETTINGS_HEADERS = ['Branch', 'Round', 'UpdatedAt'];

/**
 * 可选配置：按分行写入不同的独立 Google Sheets 文件
 * - 默认留空 {}：所有分行都写入当前绑定的同一个 Google Sheets，并自动按 Branch 名新建/追加工作表（Tab）。
 * - 以后如果需要让某些分行单独写入独立文件，只需取消下面注释并填入对应的 Spreadsheet ID：
 *
 * const BRANCH_SPREADSHEET_MAP = {
 *   'Penang': '这里填Penang表格的Spreadsheet_ID',
 *   'KL01':   '这里填KL01表格的Spreadsheet_ID'
 * };
 */
const BRANCH_SPREADSHEET_MAP = {};

/**
 * GET 接口：
 * - 不带参数：健康检查
 * - ?action=state&branch=XXX：读取该分行当前的 Round 和最近 10 条扫码记录（跨设备共享）
 */
function doGet(e) {
  const action = (e && e.parameter && e.parameter.action)
    ? String(e.parameter.action).trim()
    : '';

  if (action === 'state') {
    const branch = (e && e.parameter && e.parameter.branch)
      ? String(e.parameter.branch).trim()
      : '';

    if (!branch) {
      return jsonResponse({ status: 'error', message: 'Missing branch.' });
    }

    try {
      let round = getBranchRound(branch);
      const recentScans = getRecentBranchScans(branch, 10);

      // 如果设置表里还没有记录过该分行的 Round，但已有扫码记录，则自动沿用最新一条的 Round
      if (!round && recentScans.length > 0 && recentScans[0].round) {
        round = String(recentScans[0].round);
      }

      return jsonResponse({
        status: 'ok',
        branch: branch,
        round: round,
        recentScans: recentScans
      });
    } catch (err) {
      return jsonResponse({
        status: 'error',
        message: err && err.message ? err.message : String(err)
      });
    }
  }

  return jsonResponse({
    status: 'ok',
    message: 'Stock Take Web App is running.'
  });
}

/**
 * 接收前端 POST 提交（Content-Type: text/plain;charset=utf-8 的 JSON 字符串）
 * 支持 action:
 * - 'setRound': 保存该分行当前的 Round 到 _BranchSettings
 * - 'addScan' (默认): 写入一条扫码记录，并同步更新该分行的 Round
 * 使用 LockService 保证多人同时操作时不会互相覆盖或丢数据
 */
function doPost(e) {
  const lock = LockService.getScriptLock();

  // 最多等待 15 秒获取并发锁
  if (!lock.tryLock(15000)) {
    return jsonResponse({
      status: 'error',
      message: 'Server busy, please retry.'
    });
  }

  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({
        status: 'error',
        message: 'Empty request body.'
      });
    }

    const data = JSON.parse(e.postData.contents);
    const action = String(data.action || 'addScan').trim();
    const branch = String(data.branch || '').trim();

    if (!branch) {
      return jsonResponse({ status: 'error', message: 'Missing branch.' });
    }

    if (action === 'setRound') {
      const roundRaw = String(data.round !== undefined && data.round !== null ? data.round : '').trim();
      if (roundRaw !== '' && !/^[1-9]\d*$/.test(roundRaw)) {
        return jsonResponse({ status: 'error', message: 'Invalid round.' });
      }
      const roundValue = roundRaw === '' ? '' : Number(roundRaw);
      saveBranchRound(branch, roundValue);
      SpreadsheetApp.flush();
      return jsonResponse({
        status: 'ok',
        branch: branch,
        round: roundValue === '' ? '' : String(roundValue)
      });
    }

    const roundRaw = String(data.round || '').trim();
    const barcode = String(data.barcode || '').trim();
    const bin = String(data.bin || '').trim();
    const uom = String(data.uom || '').trim();
    const quantity = Number(data.quantity) > 0 ? Number(data.quantity) : 1;
    const inputMethod = String(data.inputMethod || 'Manual').trim();
    const timestamp = String(data.timestamp || formatNow()).trim();

    if (!roundRaw) {
      return jsonResponse({ status: 'error', message: 'Missing round.' });
    }
    if (!barcode) {
      return jsonResponse({ status: 'error', message: 'Missing barcode.' });
    }

    const roundValue = /^\d+$/.test(roundRaw) ? Number(roundRaw) : roundRaw;
    const ss = getTargetSpreadsheet(branch);
    const sheetName = sanitizeSheetName(branch);
    const sheet = getOrCreateBranchSheet(ss, sheetName);

    const nextRow = sheet.getLastRow() + 1;

    // 先将 Barcode 和 BIN 单元格强制设为纯文本格式 '@'，防止前导零丢失或误转为日期/科学计数法
    sheet.getRange(nextRow, 4).setNumberFormat('@');
    sheet.getRange(nextRow, 5).setNumberFormat('@');
    sheet.getRange(nextRow, 1, 1, 8).setValues([[
      timestamp,
      branch,
      roundValue,
      barcode,
      bin,
      uom,
      quantity,
      inputMethod
    ]]);

    // 同步保存该分行当前 Round 到 _BranchSettings
    saveBranchRound(branch, roundValue);

    // 刷新写入，确保释放锁之前其他请求能读到最新 lastRow
    SpreadsheetApp.flush();

    return jsonResponse({
      status: 'ok',
      sheet: sheetName,
      row: nextRow
    });
  } catch (err) {
    return jsonResponse({
      status: 'error',
      message: err && err.message ? err.message : String(err)
    });
  } finally {
    lock.releaseLock();
  }
}

/**
 * 读取指定分行最近 N 条扫码记录（最新在前）
 */
function getRecentBranchScans(branch, limit) {
  const ss = getTargetSpreadsheet(branch);
  const sheetName = sanitizeSheetName(branch);
  const sheet = ss.getSheetByName(sheetName);

  if (!sheet) {
    return [];
  }

  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return [];
  }

  const maxItems = limit > 0 ? limit : 10;
  const startRow = Math.max(2, lastRow - maxItems + 1);
  const numRows = lastRow - startRow + 1;
  const colCount = Math.min(HEADERS.length, Math.max(6, sheet.getLastColumn()));
  const headerRow = sheet.getRange(1, 1, 1, colCount).getDisplayValues()[0];
  const hasBinUom = String(headerRow[4] || '').trim().toUpperCase() === 'BIN';

  // 使用 getDisplayValues() 保留时间格式与条码/BIN 前导零
  const values = sheet.getRange(startRow, 1, numRows, hasBinUom ? 8 : 6).getDisplayValues();
  return values.map(function (row) {
    if (hasBinUom) {
      return {
        timestamp: row[0] || '',
        branch: row[1] || branch,
        round: row[2] || '',
        barcode: row[3] || '',
        bin: row[4] || '',
        uom: row[5] || '',
        quantity: Number(row[6]) || 1,
        inputMethod: row[7] || 'Manual'
      };
    }
    return {
      timestamp: row[0] || '',
      branch: row[1] || branch,
      round: row[2] || '',
      barcode: row[3] || '',
      bin: '',
      uom: '',
      quantity: Number(row[4]) || 1,
      inputMethod: row[5] || 'Manual'
    };
  }).reverse();
}

/**
 * 获取或创建分行 Round 设置表（_BranchSettings）
 */
function getOrCreateSettingsSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SETTINGS_SHEET_NAME);

  if (!sheet) {
    sheet = ss.insertSheet(SETTINGS_SHEET_NAME);
  }

  if (sheet.getLastRow() === 0) {
    const headerRange = sheet.getRange(1, 1, 1, SETTINGS_HEADERS.length);
    headerRange.setValues([SETTINGS_HEADERS]);
    headerRange.setFontWeight('bold');
    sheet.setFrozenRows(1);
  }

  return sheet;
}

/**
 * 从 _BranchSettings 读取指定分行当前的 Round
 */
function getBranchRound(branch) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SETTINGS_SHEET_NAME);
  if (!sheet) {
    return '';
  }

  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return '';
  }

  const rows = sheet.getRange(2, 1, lastRow - 1, 2).getDisplayValues();
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][0]).trim() === branch) {
      return String(rows[i][1] || '').trim();
    }
  }
  return '';
}

/**
 * 将指定分行当前的 Round 写入（或更新到）_BranchSettings
 */
function saveBranchRound(branch, roundValue) {
  const sheet = getOrCreateSettingsSheet();
  const lastRow = sheet.getLastRow();
  const now = formatNow();

  if (lastRow > 1) {
    const branches = sheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
    for (let i = 0; i < branches.length; i++) {
      if (String(branches[i][0]).trim() === branch) {
        const rowNum = i + 2;
        sheet.getRange(rowNum, 1, 1, 3).setValues([[branch, roundValue, now]]);
        return;
      }
    }
  }

  sheet.getRange(lastRow + 1, 1, 1, 3).setValues([[branch, roundValue, now]]);
}

/**
 * 若 BRANCH_SPREADSHEET_MAP 中配置了该分行的 Spreadsheet ID，则写入对应独立文件；
 * 否则回退到当前绑定的主 Google Sheets 文件。
 */
function getTargetSpreadsheet(branch) {
  const mappedId = Object.prototype.hasOwnProperty.call(BRANCH_SPREADSHEET_MAP, branch)
    ? String(BRANCH_SPREADSHEET_MAP[branch] || '').trim()
    : '';

  if (mappedId) {
    return SpreadsheetApp.openById(mappedId);
  }
  return SpreadsheetApp.getActiveSpreadsheet();
}

/**
 * 查找对应分行的工作表（Tab），不存在则自动新建并写入表头
 */
function getOrCreateBranchSheet(ss, sheetName) {
  let sheet = ss.getSheetByName(sheetName);

  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }

  if (sheet.getLastRow() === 0) {
    const headerRange = sheet.getRange(1, 1, 1, HEADERS.length);
    headerRange.setValues([HEADERS]);
    headerRange.setFontWeight('bold');
    sheet.setFrozenRows(1);
    // 将 D 列（Barcode）和 E 列（BIN）整列预设为纯文本格式
    sheet.getRange('D:E').setNumberFormat('@');
  }

  return sheet;
}

/**
 * 清洗工作表名称，移除 Google Sheets 不允许的字符并限制最长 100 字符
 */
function sanitizeSheetName(name) {
  const cleaned = String(name || '')
    .replace(/[:\\/?*\[\]]/g, '_')
    .trim();
  if (!cleaned) {
    return 'Default';
  }
  return cleaned.length > 100 ? cleaned.slice(0, 100) : cleaned;
}

/**
 * 兜底生成本地时间字符串（当请求未传 timestamp 时使用）
 */
function formatNow() {
  const tz = Session.getScriptTimeZone() || 'Asia/Kuala_Lumpur';
  return Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm:ss');
}

/**
 * 统一输出 JSON 响应
 */
function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
