/**
 * PPIM Solar — Backend ระบบรายงานผลสับเปลี่ยนมิเตอร์ (สำหรับพนักงานมิเตอร์ ผมต.)
 * Google Apps Script Web App — รับ login + บันทึกผลสับเปลี่ยน แล้วเขียนสถานะกลับ Google Sheet
 *
 * วิธี deploy:
 *  1) เปิด Google Sheet "PPIM Solar" (15Min…) → เมนู Extensions → Apps Script
 *  2) ลบโค้ดเดิม วางไฟล์นี้ทั้งหมด → Save
 *  3) Deploy → New deployment → เลือก type: Web app
 *       - Execute as: Me
 *       - Who has access: Anyone
 *     → Deploy → คัดลอก "Web app URL"
 *  4) เอา URL ไปตั้งใน Dashboard (Console F12):
 *       localStorage.setItem("meter_api_url","<URL>")  แล้วรีเฟรช
 *     (หรือส่ง URL ให้ Claude ฝังใน index.html ให้ถาวร)
 *
 * ต้องมี 3 แท็บในชีต:
 *  - "PPIM Solar Update"  = ข้อมูลคำขอ (มีคอลัมน์ "เลขที่คำขอ" และ "สถานะคำขอ")
 *  - "พนักงานมิเตอร์"      = ทะเบียนพนักงาน (สร้างใหม่) หัวคอลัมน์แถวแรก:
 *        รหัสพนักงาน | ชื่อ-สกุล | สังกัด | password
 *  - "ผลสับเปลี่ยนมิเตอร์" = log ผลการสับเปลี่ยน (สคริปต์สร้างให้อัตโนมัติถ้ายังไม่มี)
 */

var SHEET_ID  = '15MinRHg79n2zToLiOsacmm2Br7N9FUIEaHOxl2eqelo';   // ชีตมิเตอร์ (ข้อมูล+สถานะ+ทะเบียนพนักงาน+log)
var SLA_SHEET_ID = '1SFqBINbiTy7OsQ_OrDLzv_8slFymddakAkpgAcnWKXE';   // ชีต SLA/Grid (จุดรวมงาน)
var TAX_SHEET_ID  = '1mCtN_Hx524fiyPXkqIsRcpr73xBwx9MsN4rmklbCUxM';   // ชีต "PPIM Conect and PPIM Solar" — แท็บ PPIM02-1 = ขอขายไฟ Solar ภาษีที่ต้องดำเนินการทั้งหมด (ใช้ติด tag ในหน้า dashboard)
var TAX_TAB = 'PPIM02-1';
var MAIN_TAB  = 'PPIM Solar Update';
var EMP_TAB   = 'พนักงานมิเตอร์';
var LOG_TAB   = 'ผลสับเปลี่ยนมิเตอร์';
var LOG_USER_TAB = 'บันทึกการเข้าใช้งาน';   // log ผู้ใช้ (login/register/รายงาน) ใคร-เมื่อไหร่-ทำอะไร
var DL_LOG_TAB   = 'บันทึกการดาวน์โหลด';   // log การดาวน์โหลดไฟล์งานสับเปลี่ยน (Admin ดูได้ในเมนู Admin · action dllogs)
var TICKER_TAB   = 'ประกาศวิ่ง';            // ข้อความแถบวิ่งด้านล่าง (Admin แก้ไขได้) เก็บใน A1
var PHOTO_FOLDER_ID = '1iL62z_4VPx9DBFH4S482jhbJ3phnHyvK';        // โฟลเดอร์ Drive เก็บรูปสับเปลี่ยนมิเตอร์
var REG_PHOTO_FOLDER = 'รูปถ่ายผู้ลงทะเบียน';   // โฟลเดอร์ย่อยใน PHOTO_FOLDER_ID เก็บรูปถ่ายตอนลงทะเบียน
// ===== อนุมัติบัญชีใหม่ (Admin) =====
// บัญชีที่ลงทะเบียนใหม่ = "รออนุมัติ" → เข้าใช้งานไม่ได้จน Admin อนุมัติ · บัญชีเดิม (คอลัมน์สถานะว่าง) = ใช้งานได้ตามปกติ
// กันทุกจุดที่ตรวจรหัสผ่าน: บัญชีที่ยังไม่อนุมัติ เก็บ password ขึ้นต้นด้วย PENDING_PREFIX → pwMatch() ไม่ผ่านเสมอ
var COL_ACC_STATUS = 'สถานะบัญชี', COL_ACC_PHOTO = 'รูปถ่าย', COL_ACC_REGDATE = 'วันที่ลงทะเบียน',
    COL_ACC_APPROVER = 'ผู้อนุมัติ', COL_ACC_APPDATE = 'วันที่อนุมัติ';
var ACC_PENDING = 'รออนุมัติ', ACC_APPROVED = 'อนุมัติแล้ว', ACC_REJECTED = 'ไม่อนุมัติ';
var PENDING_PREFIX = 'pending:';
var PENDING_CONTACT = 'รอแอดมินอนุมัติ ติดต่อ ผสอ.กวว.น.1 โทร 10130';
var STATUS_AFTER_SWAP = 'รอ ผบส.กรอกข้อมูล COD ในระบบ PPIM';   // ผมต. รายงานเสร็จ (ขั้น 9)
var STATUS_AFTER_COD  = 'แจ้งผล COD เรียบร้อย';                 // ผบส. ยืนยันเสร็จ (ขั้น 10)
var STATUS_REVERT     = 'รอทดสอบเชื่อมต่อ/COD';                 // ย้อนกลับเป็น "รอสับเปลี่ยนมิเตอร์" (ขั้น 8)
var COL_SWAP_DATE = 'วันที่รายงานสับเปลี่ยน';   // คอลัมน์เก็บวันที่ ผมต. รายงานผล (ใช้จับเวลา)
var COL_SWAP_STATUS = 'สถานะการสับเปลี่ยน (ระบบ)';   // คอลัมน์ใหม่ เก็บสถานะรายงานสับเปลี่ยน แยกจาก "สถานะคำขอ" ของ PPIM (ไม่เขียนทับระบบ)
var COL_SWAP_STATUS_HOLD = 'พักไว้รอจัดสรร (สถานะ)';   // ชื่อต้องไม่มีคำว่า สถานะการสับเปลี่ยน/รายงานสับเปลี่ยน — กัน dashboard จับคอลัมน์ผิด   // Admin พักสถานะสับเปลี่ยนที่รายงานก่อนจัดสรร → คืนอัตโนมัติเมื่อบันทึกผลจัดสรร
var COL_SWAP_DATE_HOLD   = 'พักไว้รอจัดสรร (วันที่)';
var COL_CA82_STATUS = 'สถานะสร้างบัญชี CA 82 (ระบบ)';   // ผซฟ. บันทึกว่าสร้างบัญชี CA 82 แล้ว (คอลัมน์ระบบ ไม่ทับ PPIM)
var COL_CA82_NO     = 'เลขที่ CA 82 (ระบบ)';            // หมายเลข CA 82 ที่ ผซฟ. กรอก
var COL_CA82_DATE   = 'วันที่สร้างบัญชี CA 82';          // วันที่บันทึกการสร้างบัญชี
var COL_CA82_NOTE   = 'หมายเหตุ CA 82 (ระบบ)';           // หมายเหตุของ ผซฟ. (บันทึกได้ทุกเมื่อ แม้ยังไม่สร้าง CA 82)
var COL_PBS_DL_FIRST = 'วันที่ ผบส. ดาวน์โหลดเอกสารครั้งแรก (ระบบ)';   // ผบส. ดาวน์โหลด PDF เอกสารสับเปลี่ยน (ผ่าน OTP) ครั้งแรก
var COL_PBS_DL_LAST  = 'วันที่ ผบส. ดาวน์โหลดเอกสารล่าสุด (ระบบ)';
var COL_PBS_DL_N     = 'จำนวนครั้งที่ ผบส. ดาวน์โหลด (ระบบ)';
var COL_PBS_DL_BY    = 'ผู้ดาวน์โหลดเอกสาร ผบส. (ระบบ)';           // ชื่อ (รหัส) ผู้ดาวน์โหลดล่าสุด · ปิดบังเมื่อไม่ login
var CENTRAL_HUB     = 'กบล.กฟน.1';                       // จุดกลาง — จัดสรรมิเตอร์ได้ทุก กฟฟ.
var COL_ALLOC_RULE  = 'ประเภทการจัดสรร (ระบบ)';         // 1–6 + คำอธิบาย (กำหนดตอนออกเอกสารขอจัดสรร)
var COL_ALLOC_PULL  = 'วันที่ดึงข้อมูลจัดสรร';           // ดึงไป Export แล้ว = รอจัดสรรมิเตอร์
var COL_ALLOC_DATE  = 'วันที่จัดสรรมิเตอร์';             // จัดสรรจริงแล้ว
var COL_ALLOC_DOC   = 'เลขที่ขอจัดสรร';                 // เลขที่เอกสารขอจัดสรร (เช่น 001/2569) — ใส่ตอนออกเอกสาร
var COL_COD_METER = 'วันที่สับเปลี่ยนจริง ผมต. ระบุ (ระบบ)';   // วัน COD/สับเปลี่ยนจริงที่ ผมต. เลือกตอนรายงาน (ใช้ใน Export ผซฟ. เมื่อ ผบส. ยังไม่ยืนยัน COD)
var COL_COD_DATE  = 'วันที่เชื่อมต่อเข้าระบบ';   // คอลัมน์วัน COD (ถ้ามี จะเขียนตอน ผบส. ยืนยัน)
var ADMIN_SECRET  = 'PEA-N1-ADMIN-2569';   // 🔑 รหัสอนุมัติ Admin (ค่าตั้งต้น) — แก้รหัสจริงได้ที่แท็บ "ตั้งค่า" เซลล์ B1 ในชีต

// อ่านรหัสอนุมัติ Admin จากชีต (แท็บ "ตั้งค่า" B1) — ถ้าไม่มีใช้ค่าตั้งต้น ADMIN_SECRET
function getAdminSecret() {
  try {
    var ss = SpreadsheetApp.openById(SHEET_ID);
    var t = ss.getSheetByName('ตั้งค่า');
    if (!t) { t = ss.insertSheet('ตั้งค่า'); t.getRange('A1').setValue('รหัสอนุมัติ Admin'); t.getRange('B1').setValue(ADMIN_SECRET); }
    var v = String(t.getRange('B1').getValue() || '').trim();
    return v || ADMIN_SECRET;
  } catch (e) { return ADMIN_SECRET; }
}

// ===== ลายเซ็นอิเล็กทรอนิกส์ (เก็บใน Google Drive · ส่งเป็น base64 เฉพาะผู้มีสิทธิ์ ตอนออกเอกสาร) =====
// ใส่ Drive File ID ของไฟล์ลายเซ็น (PNG โปร่งใส) ที่ tab "ตั้งค่า" ช่อง B2 — ไม่ต้อง redeploy ถ้าเปลี่ยนไฟล์
function getSignatureFileId() {
  try {
    var ss = SpreadsheetApp.openById(SHEET_ID);
    var t = ss.getSheetByName('ตั้งค่า');
    if (!t) { t = ss.insertSheet('ตั้งค่า'); t.getRange('A1').setValue('รหัสอนุมัติ Admin'); t.getRange('B1').setValue(ADMIN_SECRET); }
    if (!String(t.getRange('A2').getValue()||'').trim()) t.getRange('A2').setValue('ไฟล์ลายเซ็น (Drive File ID)');
    return String(t.getRange('B2').getValue() || '').trim();
  } catch (e) { return ''; }
}
// โฟลเดอร์ Drive ที่เก็บลายเซ็น (ค่าเริ่มต้น) — ระบบจะเลือกไฟล์รูปในโฟลเดอร์นี้อัตโนมัติ (ชอบชื่อที่มี sign/ลายเซ็น/ศุภวัฒิ)
var SIGN_FOLDER_ID = '1WagmOQfevwh1ETHFb91m-8L4xFLDgkhL';
function findSignatureFile() {
  var id = getSignatureFileId();                       // ถ้าใส่ File ID ไว้ที่ B2 ใช้ไฟล์นั้นก่อน
  if (id) { try { return DriveApp.getFileById(id); } catch (e) {} }
  var folder = DriveApp.getFolderById(SIGN_FOLDER_ID);
  var it = folder.getFiles(), best = null, bestScore = -1;
  while (it.hasNext()) {
    var f = it.next(), m = String(f.getMimeType()||'').toLowerCase(), n = String(f.getName()||'').toLowerCase();
    if (m.indexOf('image/') !== 0) continue;
    var s = 0; if (n.indexOf('sign')>=0 || n.indexOf('ลายเซ็น')>=0 || n.indexOf('ศุภวัฒิ')>=0) s += 10; if (m.indexOf('png')>=0) s += 2;
    if (s > bestScore) { bestScore = s; best = f; }
  }
  return best;
}
function doGetSignature(b) {
  if (!isCentralOrAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  try {
    var f = findSignatureFile();
    if (!f) return { ok:false, error:'ไม่พบไฟล์รูปลายเซ็นในโฟลเดอร์ (อัปโหลด PNG โปร่งใสลงโฟลเดอร์ลายเซ็นก่อน)' };
    var blob = f.getBlob(); var mime = blob.getContentType() || 'image/png';
    return { ok:true, dataUrl: 'data:' + mime + ';base64,' + Utilities.base64Encode(blob.getBytes()), name: f.getName() };
  } catch (e) { return { ok:false, error:'อ่านไฟล์ลายเซ็นไม่ได้: ' + e }; }
}
// 🔧 ทดสอบ: เลือกฟังก์ชันนี้แล้วกด Run → ดู Execution log ว่าเจอไฟล์ลายเซ็นไหม
function testSignature() {
  var f = findSignatureFile();
  Logger.log(f ? ('✅ เจอไฟล์ลายเซ็น: ' + f.getName() + ' (' + f.getMimeType() + ')') : '❌ ไม่พบไฟล์รูปในโฟลเดอร์ลายเซ็น');
}

function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents || '{}');
    // ทุกบทบาทยกเว้น Admin ต้อง login ผ่าน OTP อีเมล (Admin = รหัสพนักงาน+รหัสผ่านเหมือนเดิม) → ได้ token · ทุก action ที่ส่ง emp ต้องมี token ที่ถูกต้อง (กันเรียก API ตรงด้วยรหัสผ่านอย่างเดียว)
    if (!NO_TOK_ACTIONS[body.action] && body.emp) {   // (pw = รหัสภายในที่ออกให้หลัง OTP)
      var gu = getAuthUser(body.emp, body.pw);
      if (gu && !isAdminRole(gu.role) && !tokOk(body.emp, body.tok)) {
        if (body.action === 'data') { body.emp = ''; body.pw = ''; }   // ข้อมูลสาธารณะ (ปิดบัง PDPA)
        else return json({ ok:false, error:'session_expired', msg:'หมดเวลาเข้าสู่ระบบ — กรุณา login ใหม่' });
      }
    }
    if (body.action === 'login')    return json(doLogin(body));
    if (body.action === 'loginpw')  return json(doLoginPw(body));
    if (body.action === 'changeupw') return json(doChangeUserPw(body));
    if (body.action === 'loginotp') return json(doLoginOtp(body));
    if (body.action === 'loginverify') return json(doLoginVerify(body));
    if (body.action === 'regotp')   return json(doRegOtp(body));
    if (body.action === 'data')     return json(doGetData(body));
    if (body.action === 'register') return json(doRegister(body));
    if (body.action === 'resetpw')  return json(doResetPw(body));
    if (body.action === 'setadminsecret') return json(doSetAdminSecret(body));
    if (body.action === 'clearemail') return json(doClearEmail(body));
    if (body.action === 'logstats') return json(doLogStats(body));
    if (body.action === 'changepw') return json(doChangePw(body));
    if (body.action === 'pendingusers') return json(doGetPendingUsers(body));
    if (body.action === 'dllog')        return json(doLogDownload(body));
    if (body.action === 'dllogs')       return json(doGetDownloadLogs(body));
    if (body.action === 'approveuser')  return json(doApproveUser(body));
    if (body.action === 'deleteuser')   return json(doDeleteUser(body));
    if (body.action === 'edituser')     return json(doEditUser(body));
    if (body.action === 'adduser')      return json(doAdminAddUser(body));
    if (body.action === 'tmplogin')     return json(doIssueTempLogin(body));
    if (body.action === 'report')   return json(doReport(body));
    if (body.action === 'revert')   return json(doRevert(body));
    if (body.action === 'holdswap') return json(doHoldSwap(body));
    if (body.action === 'redoc')    return json(doRedoc(body));
    if (body.action === 'pbsotp')   return json(doPbsOtp(body));
    if (body.action === 'pbsfiles') return json(doPbsFiles(body));
    if (body.action === 'redoclogs')return json(doGetRedocLogs(body));
    if (body.action === 'ca82')     return json(doCreateCA82(body));
    if (body.action === 'vendor')   return json(doSetVendor(body));
    if (body.action === 'ca82note') return json(doCa82Note(body));
    if (body.action === 'files')    return json(doGetFiles(body));
    if (body.action === 'markpull') return json(doMarkPull(body));
    if (body.action === 'allocdocs')return json(doGetAllocDocs(body));
    if (body.action === 'docpdfup') return json(doUploadAllocPdf(body));
    if (body.action === 'docpdf')   return json(doGetAllocPdf(body));
    if (body.action === 'editdoc')  return json(doEditAllocDoc(body));
    if (body.action === 'canceldoc')return json(doCancelAllocDoc(body));
    if (body.action === 'restoredoc')return json(doRestoreAllocDoc(body));
    if (body.action === 'allocdone')return json(doAllocDone(body));
    if (body.action === 'donedocs') return json(doGetAllocDoneDocs(body));
    if (body.action === 'signature')return json(doGetSignature(body));
    if (body.action === 'cod')      return json(doCod(body));
    if (body.action === 'log')      return json(doGetLog(body));
    if (body.action === 'cmtrack')  return json(doCmTrack(body));
    if (body.action === 'cmset')    return json(doCmSet(body));
    if (body.action === 'cmadd')    return json(doCmAdd(body));
    if (body.action === 'ticker')   return json(doGetTicker());
    if (body.action === 'setticker')return json(doSetTicker(body));
    return json({ ok:false, error:'unknown action' });
  } catch (err) {
    return json({ ok:false, error:String(err) });
  }
}

// เผื่อทดสอบด้วยการเปิด URL ตรง ๆ
function doGet() { return json({ ok:true, service:'PPIM meter report', ts:new Date() }); }

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function sheet(tab) {
  return SpreadsheetApp.openById(SHEET_ID).getSheetByName(tab);
}

// บันทึก log การใช้งาน (สร้างแท็บให้อัตโนมัติ)
function logUser(emp, name, role, hub, action) {
  try {
    var ss = SpreadsheetApp.openById(SHEET_ID);
    var lg = ss.getSheetByName(LOG_USER_TAB);
    if (!lg) { lg = ss.insertSheet(LOG_USER_TAB); lg.appendRow(['เวลา','รหัสพนักงาน','ชื่อ-สกุล','ตำแหน่ง','จุดร่วมงาน','การกระทำ']); }
    lg.appendRow([ new Date(), String(emp||''), String(name||''), String(role||''), String(hub||''), String(action||'') ]);
  } catch (e) {}
}

// ประวัติเปลี่ยนสถานะ "รายคำขอ" (1 แถวต่อ 1 คำขอ ต่อ 1 เหตุการณ์) — ไว้ตรวจย้อนหลังว่าใคร/เมื่อไหร่ ทำให้คำขอไหนเปลี่ยนขั้น
// คอลัมน์: เวลา · เลขที่คำขอ · เหตุการณ์ · รายละเอียด · รหัสผู้ทำ · ชื่อผู้ทำ · ตำแหน่ง   (เขียนไม่สำเร็จ = ไม่กระทบงานหลัก)
var REQ_HIST_TAB = 'ประวัติเปลี่ยนสถานะรายคำขอ';
function logReqChange(emp, name, role, action, reqNos, detail) {
  try {
    if (!reqNos || !reqNos.length) return;
    var ss = SpreadsheetApp.openById(SHEET_ID);
    var t = ss.getSheetByName(REQ_HIST_TAB);
    if (!t) { t = ss.insertSheet(REQ_HIST_TAB); t.appendRow(['เวลา','เลขที่คำขอ','เหตุการณ์','รายละเอียด','รหัสพนักงาน','ชื่อ-สกุล','ตำแหน่ง']); t.setFrozenRows(1); }
    var now = new Date(), rows = reqNos.map(function(q){ return [ now, String(q), String(action||''), String(detail||''), String(emp||''), String(name||''), String(role||'') ]; });
    t.getRange(t.getLastRow()+1, 1, rows.length, 7).setValues(rows);
  } catch (e) {}
}

// หา index คอลัมน์จากชื่อหัว (แถวแรก) — ยืดหยุ่นต่อการสลับคอลัมน์
function colIndex(headerRow, name) {
  for (var i=0;i<headerRow.length;i++){
    if (String(headerRow[i]).trim() === name) return i;
  }
  return -1;
}
// จุดร่วมงานของพนักงาน 1 แถว — ทะเบียนจริงบางบัญชีเก็บจุดไว้ในคอลัมน์หัว "กฟน.1" (คอลัมน์ "จุดร่วมงาน" ว่าง)
// ลำดับ: จุดร่วมงาน → คอลัมน์ "กฟน.1" → เดาจาก "สังกัด" (เช่น ผมต.กฟส.แม่สาย) · คืนชื่อมาตรฐานตาม HUB_LIST ถ้าจับคู่ได้
function empHub(row, h) {
  var cands = [colIndex(h,'จุดร่วมงาน'), colIndex(h,'กฟน.1')].map(function(i){ return i>=0 ? String(row[i]||'').trim() : ''; });
  var iD = colIndex(h,'สังกัด'), dept = iD>=0 ? String(row[iD]||'') : '';
  var m = dept.match(/กฟ[จอสฟ]\.?\s*\S+(\s+2)?/); if (m) cands.push(m[0]);
  for (var k=0;k<cands.length;k++){ if (!cands[k]) continue; var c = canonHub(cands[k]); if (c) return c; }
  return cands[0] || '';
}

// ===== กฟฟ. ในสังกัด (สิทธิ์ดาวน์โหลดรายการงานสับเปลี่ยน · 1 ธ.ค. 2569) =====
// คอลัมน์ "กฟฟ. ในสังกัด" ในทะเบียน (เลือกตอนสมัคร · Admin แก้ในชีตได้) → ว่าง = เดาจาก "สังกัด" (เช่น ผมต.กฟส.พร้าว)
// ต้องอยู่ในจุดร่วมงานของพนักงาน ไม่งั้นไม่ใช้ · คืน '' = ดาวน์โหลดได้ทั้งจุดร่วมงาน (สังกัดหัวจุด / ระบุไม่ได้)
var COL_EMP_OFFICE = 'กฟฟ. ในสังกัด';
function officeKey(s) { return String(s||'').replace(/^กฟ[ก-ฮ]\.?\s*/,'').replace(/\s+/g,'').replace(/^เมือง(?=เชียงใหม่|เชียงราย|ลำพูน|ลำปาง|พะเยา|แม่ฮ่องสอน)/,'').trim(); }
function officeInHub(office, hub) {
  var k = officeKey(office); if (!k || !hub) return '';
  if (k === officeKey(hub)) return '';                       // สังกัดหัวจุด = ทั้งจุดร่วมงาน
  for (var key in DEFAULT_HUB_MAP) if (officeKey(key) === k && canonHub(DEFAULT_HUB_MAP[key]) === hub) return key;
  return '';
}
function empOffice(row, h, hub) {
  var iO = colIndex(h, COL_EMP_OFFICE), v = iO>=0 ? String(row[iO]||'').trim() : '';
  if (v) return officeInHub(v, hub);
  var iD = colIndex(h,'สังกัด'), dept = iD>=0 ? String(row[iD]||'') : '';
  var m = dept.match(/กฟ[ก-ฮ]\.?\s*[^\s,()\/]+(\s+2)?/);
  return m ? officeInHub(m[0], hub) : '';
}

// ===== รหัสผ่าน: เก็บเป็น hash (SHA-256 + salt รายคน) รูปแบบ "h1$<salt>$<hex>" =====
// ยังรับรหัสข้อความธรรมดา (บัญชีเดิม/Admin พิมพ์ทับในชีต) แล้วแปลงเป็น hash ให้ตอน login สำเร็จ
function sha256Hex(str) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, str, Utilities.Charset.UTF_8)
    .map(function(b){ return ('0'+(b & 0xff).toString(16)).slice(-2); }).join('');
}
function isHashed(stored) { return /^h1\$[^$]+\$[0-9a-f]{64}$/.test(String(stored||'')); }
function makeHash(pw) {
  var salt = Utilities.getUuid().replace(/-/g,'');
  return 'h1$' + salt + '$' + sha256Hex(salt + String(pw));
}
function pwMatch(stored, pw) {
  stored = String(stored==null?'':stored); pw = String(pw==null?'':pw);
  if (!pw) return false;
  if (stored.indexOf(PENDING_PREFIX) === 0) return false;   // บัญชีรออนุมัติ/ไม่อนุมัติ → ใช้รหัสผ่านไม่ได้ทุกจุด
  if (isHashed(stored)) { var p = stored.split('$'); return sha256Hex(p[1] + pw) === p[2]; }
  return stored !== '' && stored === pw;   // รหัสแบบเดิม (ข้อความธรรมดา)
}
// Admin รีเซ็ตรหัสผ่านให้พนักงานทีละคน → เก็บเป็น hash ทันที
function doResetPw(b) {
  if (!isAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var target = String(b.target||'').trim(), npw = String(b.newPw||'');
  if (!target || npw.length < 4) return { ok:false, error:'รหัสผ่านใหม่ต้องมีอย่างน้อย 4 ตัวอักษร' };
  var sh = sheet(EMP_TAB); if (!sh) return { ok:false, error:'ไม่พบแท็บ '+EMP_TAB };
  var data = sh.getDataRange().getValues(), h = data[0];
  var iE = colIndex(h,'รหัสพนักงาน'), iN = colIndex(h,'ชื่อ-สกุล'), iR = colIndex(h,'ตำแหน่ง'), iH = colIndex(h,'จุดร่วมงาน'), iP = colIndex(h,'password');
  if (iE<0 || iP<0) return { ok:false, error:'ไม่พบคอลัมน์ รหัสพนักงาน/password' };
  for (var r=1;r<data.length;r++){
    if (String(data[r][iE]).trim() === target) {
      var wasPending = String(data[r][iP]).indexOf(PENDING_PREFIX) === 0;
      sh.getRange(r+1, iP+1).setValue((wasPending ? PENDING_PREFIX : '') + makeHash(npw));   // รีเซ็ตไม่ถือเป็นการอนุมัติ
      logUser(b.emp, b.name, 'Admin', '', 'รีเซ็ตรหัสผ่าน: '+target+' ('+String(data[r][iN]||'')+')');
      return { ok:true, name:String(data[r][iN]||''), role:iR>=0?String(data[r][iR]||''):'', hub:iH>=0?String(data[r][iH]||''):'' };
    }
  }
  return { ok:false, error:'ไม่พบรหัสพนักงาน '+target };
}
// ผู้ใช้เปลี่ยนรหัสผ่านเอง (ต้องใส่รหัสเดิมถูก · บัญชีรออนุมัติเปลี่ยนไม่ได้ เพราะ pwMatch ไม่ผ่าน)
function doChangePw(b) {
  var emp = String(b.emp||'').trim(), oldPw = String(b.oldPw||''), npw = String(b.newPw||'');
  if (!emp || !oldPw) return { ok:false, error:'กรอกรหัสพนักงานและรหัสผ่านเดิม' };
  if (npw.length < 4) return { ok:false, error:'รหัสผ่านใหม่ต้องมีอย่างน้อย 4 ตัวอักษร' };
  if (npw === oldPw) return { ok:false, error:'รหัสผ่านใหม่ต้องไม่ซ้ำรหัสเดิม' };
  var sh = sheet(EMP_TAB); if (!sh) return { ok:false, error:'ไม่พบแท็บ '+EMP_TAB };
  var data = sh.getDataRange().getValues(), h = data[0];
  var iE = colIndex(h,'รหัสพนักงาน'), iN = colIndex(h,'ชื่อ-สกุล'), iR = colIndex(h,'ตำแหน่ง'), iH = colIndex(h,'จุดร่วมงาน'), iP = colIndex(h,'password');
  for (var r=1;r<data.length;r++){
    if (String(data[r][iE]).trim() !== emp) continue;
    var st = String(data[r][iP]==null?'':data[r][iP]);
    if (st.indexOf(PENDING_PREFIX) === 0 && pwMatch(st.slice(PENDING_PREFIX.length), oldPw)) return { ok:false, error:'pending', msg:PENDING_CONTACT };
    if (!pwMatch(st, oldPw)) return { ok:false, error:'invalid' };
    sh.getRange(r+1, iP+1).setValue(makeHash(npw));
    logUser(emp, String(data[r][iN]||''), iR>=0?String(data[r][iR]||''):'', iH>=0?String(data[r][iH]||''):'', 'เปลี่ยนรหัสผ่านเอง');
    return { ok:true };
  }
  return { ok:false, error:'invalid' };
}
// รันเองใน Apps Script ครั้งเดียว (เลือกฟังก์ชันนี้ → Run): แปลงรหัสข้อความธรรมดาที่เหลือทั้งหมดเป็น hash
function migratePasswords() {
  var sh = sheet(EMP_TAB); if (!sh) { Logger.log('ไม่พบแท็บ '+EMP_TAB); return; }
  var data = sh.getDataRange().getValues(), iP = colIndex(data[0],'password'), n = 0;
  for (var r=1;r<data.length;r++){
    var v = data[r][iP];
    if (String(v) !== '' && !isHashed(v) && String(v).indexOf(PENDING_PREFIX) !== 0) { sh.getRange(r+1, iP+1).setValue(makeHash(v)); n++; }
  }
  Logger.log('แปลงรหัสผ่านเป็น hash แล้ว '+n+' บัญชี');
}

// ===== Login ด้วย OTP อีเมล @pea.co.th (ทุกบทบาทยกเว้น Admin) =====
var EMAIL_RE = /^[A-Za-z0-9._%+\-]+@pea\.co\.th$/i;
var TOK_TTL = 21600;   // token เข้าใช้งาน 6 ชม. (สูงสุดของ CacheService) · login ใหม่ = token เดิมใช้ไม่ได้
var NO_TOK_ACTIONS = { login:1, loginpw:1, loginotp:1, loginverify:1, register:1, regotp:1, changepw:1, ticker:1, allocdocs:1, donedocs:1 };
function isAdminRole(r) { return String(r||'').toLowerCase().indexOf('admin') >= 0; }
function normEmail(e) { return String(e||'').trim().toLowerCase(); }
// เซสชันหลายเครื่อง/หลายแท็บได้พร้อมกัน (login ใหม่ไม่ทำให้เซสชันอื่นหลุด) · เก็บใน CacheService 6 ชม.
function tokOk(emp, tok) { var t = String(tok||''); return !!t && CacheService.getScriptCache().get('tok_' + String(emp).trim() + '_' + t) === '1'; }
function issueTok(emp) { var t = Utilities.getUuid(); CacheService.getScriptCache().put('tok_' + String(emp).trim() + '_' + t, '1', TOK_TTL); return t; }
function sesPut(emp, pw) { CacheService.getScriptCache().put('ses_' + String(emp).trim() + '_' + sha256Hex(pw), '1', TOK_TTL); }
function sesOk(emp, pw) { return !!pw && CacheService.getScriptCache().get('ses_' + String(emp).trim() + '_' + sha256Hex(String(pw))) === '1'; }
// ตรวจรหัสของแถวบัญชี: รหัสเซสชันที่ออกให้หลัง OTP (ใหม่) หรือรหัสในชีต (เดิม)
function pwMatchE(emp, stored, pw) { if (String(stored||'').indexOf(PENDING_PREFIX) === 0) return false; return sesOk(emp, pw) || pwMatch(stored, pw); }
function genOtp() { return ('000000' + (parseInt(Utilities.getUuid().replace(/-/g,'').slice(0,8), 16) % 1000000)).slice(-6); }
function empEmailCol(h) { for (var c=0;c<h.length;c++) if (/อีเมล|email/i.test(String(h[c]))) return c; return -1; }
function emailUsedByOther(emp, email) {
  var sh = sheet(EMP_TAB); if (!sh) return false;
  var data = sh.getDataRange().getValues(), h = data[0], iE = colIndex(h,'รหัสพนักงาน'), iM = empEmailCol(h);
  if (iM < 0) return false;
  for (var r=1;r<data.length;r++) if (String(data[r][iE]).trim() !== String(emp).trim() && normEmail(data[r][iM]) === email) return true;
  return false;
}
function genSecret() { return Utilities.getUuid().replace(/-/g,'') + Utilities.getUuid().replace(/-/g,''); }
// หาแถวบัญชีจากรหัสพนักงาน (ไม่ใช้รหัสผ่าน — ยืนยันตัวตนด้วย OTP อีเมลแทน) · คืน null ถ้าไม่พบ
function acctByEmp(emp) {
  var sh = sheet(EMP_TAB); if (!sh || !emp) return null;
  var data = sh.getDataRange().getValues(), h = data[0];
  var iE = colIndex(h,'รหัสพนักงาน'), iP = colIndex(h,'password'), iS = colIndex(h, COL_ACC_STATUS), pend = -1;
  for (var r=1;r<data.length;r++){
    if (String(data[r][iE]).trim() !== emp) continue;
    var st = String(data[r][iP]==null?'':data[r][iP]);
    if (st.indexOf(PENDING_PREFIX) === 0) { if (pend < 0) pend = r; continue; }
    return { sh:sh, data:data, h:h, r:r, pending:false, iP:iP };
  }
  if (pend >= 0) return { sh:sh, data:data, h:h, r:pend, pending:true, rejected:(iS>=0 ? String(data[pend][iS]||'') : ACC_PENDING) === ACC_REJECTED, iP:iP };
  return null;
}
function loginPayload(a, emp, pw) {
  var data = a.data, h = a.h, r = a.r, iN = colIndex(h,'ชื่อ-สกุล'), iR = colIndex(h,'ตำแหน่ง'), iD = colIndex(h,'สังกัด');
  sesPut(emp, pw);   // รหัสเซสชันนี้ใช้ได้ 6 ชม. (ไม่แตะรหัสในชีต → login หลายเครื่องได้)
  var nm = String(data[r][iN]||''), rl = iR>=0 ? String(data[r][iR]||'') : '', hb = empHub(data[r], h);
  return { ok:true, name:nm, dept:String(data[r][iD]||''), hub:hb, role:rl, office:empOffice(data[r], h, canonHub(hb)), pw:pw };
}
function acctInfo(a) {
  var h = a.h, r = a.r, iN = colIndex(h,'ชื่อ-สกุล'), iR = colIndex(h,'ตำแหน่ง');
  return { name:String(a.data[r][iN]||''), role: iR>=0 ? String(a.data[r][iR]||'') : '', hub: empHub(a.data[r], h) };
}
function doLogin(b) {   // Admin เท่านั้น: รหัสพนักงาน + รหัสผ่าน (ไม่ใช้ OTP) · บทบาทอื่นใช้ loginotp/loginverify
  var emp = String(b.emp||'').trim(), pw = String(b.pw||'');
  if (!emp || !pw) return { ok:false, error:'missing credentials' };
  var sh = sheet(EMP_TAB); if (!sh) return { ok:false, error:'ไม่พบแท็บ '+EMP_TAB };
  var data = sh.getDataRange().getValues(), h = data[0];
  var iE = colIndex(h,'รหัสพนักงาน'), iP = colIndex(h,'password'), iR = colIndex(h,'ตำแหน่ง'), iN = colIndex(h,'ชื่อ-สกุล'), iD = colIndex(h,'สังกัด');
  for (var r=1;r<data.length;r++){
    if (String(data[r][iE]).trim() !== emp) continue;
    var rl = iR>=0 ? String(data[r][iR]||'') : '';
    if (!isAdminRole(rl)) continue;
    if (!pwMatch(data[r][iP], pw)) continue;
    if (!isHashed(data[r][iP])) sh.getRange(r+1, iP+1).setValue(makeHash(pw));
    var hb = empHub(data[r], h), nm = String(data[r][iN]||'');
    logUser(emp, nm, rl, hb, 'เข้าสู่ระบบ (Admin)');
    return { ok:true, name:nm, dept:String(data[r][iD]||''), hub:hb, role:rl, office:empOffice(data[r], h, canonHub(hb)) };
  }
  return { ok:false, error:'invalid' };
}
// ตรวจอีเมลก่อนส่ง/ตรวจ OTP · คืน {email} หรือ {error}
function loginEmailCheck(emp, email, inf) {
  if (!EMAIL_RE.test(email)) return { error:'กรอกอีเมล PEA ที่ลงท้ายด้วย @pea.co.th' };
  var bound = empEmail(emp);
  if (bound && normEmail(bound) !== email) { logUser(emp, inf.name, inf.role, '', 'OTP login: อีเมลไม่ตรงกับที่ผูกไว้ (' + email + ')'); return { error:'อีเมลไม่ตรงกับที่ผูกไว้กับรหัสพนักงานนี้ (' + maskEmail(bound) + ')' }; }
  if (!bound && emailUsedByOther(emp, email)) return { error:'อีเมลนี้ถูกผูกกับรหัสพนักงานอื่นแล้ว' };
  return { email:email, bound:!!bound };
}
// ข้อความเมื่อส่งอีเมลไม่สำเร็จ — โควตาอีเมลรายวันเต็มให้บอกตรงๆ (โควตาคืนประมาณ 07:00 น. เวลาไทย)
function mailFailMsg(e) {
  var m = String(e && e.message || e);
  if (/too many times|quota|limit|exceeded|เกิน/i.test(m)) { try { Logger.log('โควตาอีเมลเต็ม: ' + m); } catch (x) {} return 'ระบบส่งอีเมลเกินโควตารายวัน — ลองใหม่พรุ่งนี้หลัง 07:00 น. หรือติดต่อ ผสอ.กวว.น.1 โทร 10130'; }
  return 'ส่งอีเมลไม่สำเร็จ: ' + m;
}
// กันกดขอ OTP ถี่: ขอซ้ำภายใน 60 วินาที = ไม่ส่งเมลใหม่ (รหัสเดิมยังใช้ได้) · ไม่นับโควตา "ขอบ่อยเกินไป" และไม่กินโควตาอีเมล
function otpCoolOn(kind, emp) { var c = CacheService.getScriptCache(), k = 'otpcd_' + kind + '_' + emp; if (c.get(k)) return true; c.put(k, '1', 60); return false; }
function sendOtpMail(to, subject, code, purpose) {
  MailApp.sendEmail(to, subject, 'รหัส OTP ของท่านคือ ' + code + '\n\nใช้สำหรับ' + purpose + ' (ใช้ได้ 1 ครั้ง หมดอายุใน 5 นาที)\nห้ามบอกรหัสนี้กับผู้อื่น · ถ้าท่านไม่ได้เป็นผู้ขอ ให้เพิกเฉยและแจ้ง Admin\n\nระบบรายงานสถานะคำขอโครงการโซลาร์ภาคประชาชน ปี 2569 กฟน.1');
}

// ===== รหัสผ่านผู้ใช้ (ไม่ใช่ Admin) + อุปกรณ์ที่เชื่อถือ (23 ธ.ค. 2569) =====
// OTP อีเมลครั้งแรก/เมื่อเปลี่ยนเครื่อง/ทุก 90 วัน · ครั้งอื่นใช้ รหัสพนักงาน + รหัสผ่านที่ตั้งเอง
// เก็บ hash แยกคอลัมน์ (ไม่ปนกับ password ของระบบ/Admin) · อุปกรณ์เก็บเฉพาะ hash ของรหัสเครื่อง (สูงสุด 5 เครื่อง)
var COL_UPW = 'รหัสผ่านผู้ใช้', COL_TRUST = 'อุปกรณ์ที่เชื่อถือ';
var TRUST_DAYS = 90, TRUST_MAX = 5, UPW_MAXFAIL = 5, UPW_LOCK_SEC = 900, UPW_MIN = 8;
function validUserPw(pw, emp) {
  pw = String(pw||'');
  if (pw.length < UPW_MIN) return 'รหัสผ่านต้องมีอย่างน้อย ' + UPW_MIN + ' ตัวอักษร';
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'รหัสผ่านต้องมีทั้งตัวอักษรอังกฤษและตัวเลข';
  if (emp && pw === String(emp).trim()) return 'รหัสผ่านต้องไม่ซ้ำรหัสพนักงาน';
  return '';
}
function devHash(emp, dev) { dev = String(dev||''); return /^[A-Za-z0-9]{16,64}$/.test(dev) ? sha256Hex('dev|' + String(emp).trim() + '|' + dev) : ''; }
function trustParse(raw) {
  var arr = []; try { arr = JSON.parse(String(raw||'[]')); } catch (e) { arr = []; }
  if (!(arr instanceof Array)) arr = [];
  var cut = Date.now() - TRUST_DAYS * 86400000;
  return arr.filter(function(x){ return x && x.d && Number(x.t) > cut; });
}
function trustAdd(list, dh, now) {
  list = list.filter(function(x){ return x.d !== dh; }); list.push({ d:dh, t:now });
  while (list.length > TRUST_MAX) list.shift();
  return list;
}
// เขียนรหัสผ่านผู้ใช้ / อุปกรณ์ที่เชื่อถือ ลงแถวของบัญชี (a = acctByEmp)
function acctSetUserFields(a, newPw, devH) {
  var sh = a.sh, h = a.h, r = a.r;
  function ensureCol(nm){ var i=colIndex(h,nm); if(i<0){ i=h.length; sh.getRange(1,i+1).setValue(nm); h.push(nm);} return i; }
  if (newPw) sh.getRange(r+1, ensureCol(COL_UPW)+1).setValue(makeHash(newPw));
  if (devH) {
    var iT = ensureCol(COL_TRUST), cur = iT < a.data[r].length ? a.data[r][iT] : '';
    sh.getRange(r+1, iT+1).setValue(JSON.stringify(trustAdd(trustParse(cur), devH, Date.now())));
  }
}
function acctUpwHash(a) { var i = colIndex(a.h, COL_UPW); return i >= 0 && i < a.data[a.r].length ? String(a.data[a.r][i]||'') : ''; }
// เข้าสู่ระบบด้วย รหัสพนักงาน + รหัสผ่านผู้ใช้ — ต้องเป็นเครื่องที่เคยยืนยัน OTP ภายใน 90 วัน มิฉะนั้นให้ใช้ OTP
function doLoginPw(b) {
  var emp = String(b.emp||'').trim(), upw = String(b.upw||'');
  if (!emp || !upw) return { ok:false, error:'กรอกรหัสพนักงานและรหัสผ่าน' };
  var a = acctByEmp(emp);
  if (!a || a.pending || a.rejected) return { ok:false, error:'need_otp', reason:'no_pw' };   // ไม่บอกว่ามีบัญชีหรือไม่
  var inf = acctInfo(a);
  if (isAdminRole(inf.role)) return { ok:false, error:'Admin เข้าสู่ระบบด้วยรหัสผ่านของ Admin (ปุ่ม 👑 ด้านล่าง)' };
  var cache = CacheService.getScriptCache(), fk = 'upwfail_' + emp, nf = Number(cache.get(fk) || 0);
  if (nf >= UPW_MAXFAIL) return { ok:false, error:'locked', msg:'กรอกรหัสผ่านผิดเกินกำหนด — รอ 15 นาที หรือกด “รับ OTP ทางอีเมล” เพื่อตั้งรหัสผ่านใหม่' };
  // รหัสชั่วคราวที่ Admin ออกให้ (28 ธ.ค. 2569): ใช้ได้ครั้งเดียวใน TMP_LOGIN_SEC วินาที ข้ามขั้น OTP/ตรวจเครื่อง แล้วบังคับตั้งรหัสผ่านใหม่ทันที · ผิดนับรวมในโควตารหัสผ่านผิด
  var tmpH = cache.get('tmplogin_' + emp);
  if (tmpH && sha256Hex('tmp|' + emp + '|' + String(upw).trim().toUpperCase()) === tmpH) {
    cache.remove('tmplogin_' + emp); cache.remove(fk); cache.put('tmpok_' + emp, '1', TMP_LOGIN_SEC);
    var pwT = genSecret(), outT = loginPayload(a, emp, pwT); outT.tok = issueTok(emp); outT.mustSetPw = true;
    logUser(emp, outT.name, outT.role, outT.hub, 'เข้าสู่ระบบด้วยรหัสชั่วคราวที่ Admin ออกให้ (ต้องตั้งรหัสผ่านใหม่)');
    return outT;
  }
  var stored = acctUpwHash(a);
  if (!stored) return { ok:false, error:'need_otp', reason:'no_pw' };   // ยังไม่เคยตั้งรหัสผ่าน → ต้องรับ OTP แล้วตั้งรหัสผ่าน
  if (!pwMatch(stored, upw)) {
    nf++; cache.put(fk, String(nf), UPW_LOCK_SEC);
    logUser(emp, inf.name, inf.role, '', 'รหัสผ่านผิด (ครั้งที่ ' + nf + ')');
    return { ok:false, error:'invalid', left: Math.max(0, UPW_MAXFAIL - nf) };
  }
  var dh = devHash(emp, b.dev), iT = colIndex(a.h, COL_TRUST), tl = trustParse(iT >= 0 && iT < a.data[a.r].length ? a.data[a.r][iT] : '');
  if (!dh || !tl.some(function(x){ return x.d === dh; })) { logUser(emp, inf.name, inf.role, '', 'รหัสผ่านถูก แต่เครื่องนี้ยังไม่ผ่าน OTP ใน ' + TRUST_DAYS + ' วัน → ขอ OTP'); return { ok:false, error:'need_otp', reason:'device' }; }
  cache.remove(fk);
  var pw = genSecret(), out = loginPayload(a, emp, pw); out.tok = issueTok(emp);
  logUser(emp, out.name, out.role, out.hub, 'เข้าสู่ระบบ (รหัสผ่าน)');
  return out;
}
// ผู้ใช้ (ไม่ใช่ Admin) เปลี่ยนรหัสผ่านเอง หลังเข้าระบบ — ต้องใส่รหัสเดิม (ถ้ามี) · ผิดนับรวมกับตัวล็อก 5 ครั้ง
function doChangeUserPw(b) {
  var emp = String(b.emp||'').trim(), gu = getAuthUser(emp, b.pw);
  if (!gu || isAdminRole(gu.role)) return { ok:false, error:'forbidden' };
  var a = acctByEmp(emp); if (!a || a.pending) return { ok:false, error:'forbidden' };
  var pe = validUserPw(b.newPw, emp); if (pe) return { ok:false, error:pe };
  var cache = CacheService.getScriptCache(), fk = 'upwfail_' + emp, nf = Number(cache.get(fk) || 0), stored = acctUpwHash(a);
  if (nf >= UPW_MAXFAIL) return { ok:false, error:'ใส่รหัสผ่านเดิมผิดเกินกำหนด — รอ 15 นาที หรือออกจากระบบแล้วใช้ “ลืมรหัสผ่าน (OTP)”' };
  var tmpOk = cache.get('tmpok_' + emp) === '1';   // เข้าด้วยรหัสชั่วคราวภายใน 30 นาที → ตั้งรหัสใหม่ได้โดยไม่ต้องใส่รหัสเดิม (ใช้ครั้งเดียว)
  if (stored && !tmpOk) {
    if (!pwMatch(stored, String(b.oldPw||''))) { cache.put(fk, String(nf+1), UPW_LOCK_SEC); return { ok:false, error:'invalid' }; }
    if (String(b.oldPw) === String(b.newPw)) return { ok:false, error:'รหัสผ่านใหม่ต้องไม่ซ้ำรหัสเดิม' };
  }
  if (tmpOk) cache.remove('tmpok_' + emp);
  acctSetUserFields(a, String(b.newPw), '');
  cache.remove(fk);
  logUser(emp, gu.name, gu.role, '', 'เปลี่ยนรหัสผ่านเอง');
  return { ok:true };
}
function doLoginOtp(b) {
  var emp = String(b.emp||'').trim(), email = normEmail(b.email);
  var a = acctByEmp(emp); if (!a) return { ok:false, error:'not_registered' };
  if (a.rejected) return { ok:false, error:'rejected', msg:'บัญชีนี้ไม่ได้รับการอนุมัติ ติดต่อ ผสอ.กวว.น.1 โทร 10130' };
  var inf = acctInfo(a);
  if (isAdminRole(inf.role)) return { ok:false, error:'Admin เข้าสู่ระบบด้วยรหัสพนักงาน + รหัสผ่าน (ไม่ใช้ OTP)' };
  if (false) {
    return { ok:false, error:'need_admin_code', msg: String(b.adminCode||'') ? 'รหัสอนุมัติ Admin ไม่ถูกต้อง' : 'ผูกอีเมลครั้งแรกของ Admin ต้องกรอกรหัสอนุมัติ Admin' };
  }
  var ck = loginEmailCheck(emp, email, inf); if (ck.error) return { ok:false, error:ck.error };
  var cache = CacheService.getScriptCache(), nk = 'lgotpn_' + emp, n = Number(cache.get(nk) || 0);
  if (cache.get('lgotp_' + emp) && otpCoolOn('lg', emp)) return { ok:true, to:maskEmail(email), ttl:PBS_OTP_TTL, firstBind:!ck.bound, hasPw:!!acctUpwHash(a), again:true };   // ส่งไปแล้วไม่ถึง 1 นาที → ใช้รหัสเดิม
  if (n >= PBS_OTP_MAXREQ) return { ok:false, error:'ขอรหัส OTP บ่อยเกินไป — รอ 10 นาทีแล้วลองใหม่' };
  cache.put(nk, String(n+1), 600); cache.put('otpcd_lg_' + emp, '1', 60);
  var code = genOtp();
  cache.put('lgotp_' + emp, JSON.stringify({ h:otpHash(code, emp, email + '|login'), e:email, n:0 }), PBS_OTP_TTL);
  try { sendOtpMail(email, 'รหัส OTP เข้าสู่ระบบ PPIM Solar', code, 'เข้าสู่ระบบ'); }
  catch (e) { cache.remove('lgotp_' + emp); cache.remove('otpcd_lg_' + emp); return { ok:false, error:mailFailMsg(e) }; }
  logUser(emp, inf.name, inf.role, '', 'ขอ OTP เข้าสู่ระบบ → ' + maskEmail(email));
  return { ok:true, to:maskEmail(email), ttl:PBS_OTP_TTL, firstBind:!ck.bound, hasPw:!!acctUpwHash(a) };
}
function doLoginVerify(b) {
  var emp = String(b.emp||'').trim(), email = normEmail(b.email), code = String(b.otp||'').trim();
  var a = acctByEmp(emp); if (!a || a.rejected) return { ok:false, error:'invalid' };
  var inf = acctInfo(a);
  if (isAdminRole(inf.role)) return { ok:false, error:'Admin เข้าสู่ระบบด้วยรหัสผ่าน' };
  if (!/^\d{6}$/.test(code)) return { ok:false, error:'กรอกรหัส OTP 6 หลัก' };
  var newPw = String(b.newPw||''), hadPw = !!acctUpwHash(a);   // ตั้ง/ตั้งใหม่รหัสผ่านพร้อมยืนยัน OTP (ตรวจก่อน เพื่อไม่ให้ OTP ถูกใช้ทิ้ง)
  if (!hadPw && !newPw) return { ok:false, error:'ตั้งรหัสผ่านสำหรับเข้าครั้งต่อไปก่อน (อย่างน้อย ' + UPW_MIN + ' ตัว มีตัวอักษรและตัวเลข)', needNewPw:true };
  if (newPw) { var pe = validUserPw(newPw, emp); if (pe) return { ok:false, error:pe, needNewPw:true }; }
  var cache = CacheService.getScriptCache(), key = 'lgotp_' + emp, raw = cache.get(key);
  if (!raw) return { ok:false, error:'รหัส OTP หมดอายุหรือยังไม่ได้ขอ — กดขอรหัสใหม่' };
  var o = JSON.parse(raw);
  if (o.e !== email || o.h !== otpHash(code, emp, email + '|login')) {
    o.n = (o.n||0) + 1;
    logUser(emp, inf.name, inf.role, '', 'OTP เข้าสู่ระบบผิด (ครั้งที่ ' + o.n + ')');
    if (o.n >= PBS_OTP_MAXTRY) { cache.remove(key); return { ok:false, error:'กรอกรหัสผิดเกินกำหนด — กดขอรหัสใหม่' }; }
    cache.put(key, JSON.stringify(o), PBS_OTP_TTL);
    return { ok:false, error:'รหัส OTP ไม่ถูกต้อง (เหลือ ' + (PBS_OTP_MAXTRY - o.n) + ' ครั้ง)' };
  }
  cache.remove(key);   // ใช้ได้ครั้งเดียว
  var ck = loginEmailCheck(emp, email, inf); if (ck.error) return { ok:false, error:ck.error };
  var sh = a.sh, h = a.h, r = a.r;
  function ensureCol(nm){ var i=colIndex(h,nm); if(i<0){ i=h.length; sh.getRange(1,i+1).setValue(nm); h.push(nm);} return i; }
  var bindMsg = '';
  if (!ck.bound) {   // ผูกอีเมลครั้งแรก (ครั้งต่อไปต้องตรง)
    var iM = empEmailCol(h); if (iM < 0) iM = ensureCol('อีเมล');
    sh.getRange(r+1, iM+1).setValue(email); bindMsg = ' · ผูกอีเมลครั้งแรก';
  }
  if (a.pending) {   // บัญชีที่รออนุมัติ: ยืนยันอีเมล PEA สำเร็จ = อนุมัติอัตโนมัติ (ไม่ต้องรอ Admin)
    var iS = ensureCol(COL_ACC_STATUS), iAp = ensureCol(COL_ACC_APPROVER), iAd = ensureCol(COL_ACC_APPDATE);
    sh.getRange(r+1, iS+1).setValue(ACC_APPROVED); sh.getRange(r+1, iAp+1).setValue('OTP อีเมล ' + email); sh.getRange(r+1, iAd+1).setValue(new Date());
    a.pending = false; bindMsg += ' · อนุมัติอัตโนมัติ';
  }
  acctSetUserFields(a, newPw, devHash(emp, b.dev));   // รหัสผ่านใหม่ (ถ้ากรอก) + จำเครื่องนี้ 90 วัน
  if (newPw) bindMsg += hadPw ? ' · ตั้งรหัสผ่านใหม่' : ' · ตั้งรหัสผ่านครั้งแรก';
  CacheService.getScriptCache().remove('upwfail_' + emp);
  var pw = genSecret(), out = loginPayload(a, emp, pw);
  out.tok = issueTok(emp);
  logUser(emp, out.name, out.role, out.hub, 'เข้าสู่ระบบ (OTP อีเมล ' + maskEmail(email) + ')' + bindMsg);
  return out;
}
// ส่ง OTP ยืนยันอีเมลตอนลงทะเบียน (ยังไม่มีบัญชี)
function doRegOtp(b) {
  var emp = String(b.emp||'').trim(), email = normEmail(b.email);
  var regAdm = isAdminRole(String(b.role||''));
  if (regAdm) return { ok:false, error:'Admin ไม่ต้องใช้ OTP — ใช้รหัสผ่าน + รหัสอนุมัติ Admin' };
  if (!emp) return { ok:false, error:'กรอกรหัสพนักงาน' };
  if (!regAdm && !EMAIL_RE.test(email)) return { ok:false, error:'กรอกอีเมล PEA ที่ลงท้ายด้วย @pea.co.th' };
  var sh = sheet(EMP_TAB);
  if (sh) { var d = sh.getDataRange().getValues(), iE = colIndex(d[0],'รหัสพนักงาน'); for (var r=1;r<d.length;r++) if (String(d[r][iE]).trim() === emp) return { ok:false, error:'exists' }; }
  if (!regAdm && emailUsedByOther(emp, email)) return { ok:false, error:'อีเมลนี้ถูกผูกกับรหัสพนักงานอื่นแล้ว' };
  var cache = CacheService.getScriptCache(), nk = 'rgotpn_' + emp, n = Number(cache.get(nk) || 0);
  if (cache.get('rgotp_' + emp) && otpCoolOn('rg', emp)) return { ok:true, to:maskEmail(email), ttl:PBS_OTP_TTL, again:true };
  if (n >= PBS_OTP_MAXREQ) return { ok:false, error:'ขอรหัส OTP บ่อยเกินไป — รอ 10 นาทีแล้วลองใหม่' };
  cache.put(nk, String(n+1), 600); cache.put('otpcd_rg_' + emp, '1', 60);
  var code = genOtp();
  cache.put('rgotp_' + emp, JSON.stringify({ h:otpHash(code, emp, email + '|reg'), e:email, n:0 }), PBS_OTP_TTL);
  try { sendOtpMail(email, 'รหัส OTP ยืนยันอีเมลลงทะเบียน PPIM Solar', code, 'ยืนยันอีเมลเพื่อลงทะเบียน'); }
  catch (e) { cache.remove('rgotp_' + emp); cache.remove('otpcd_rg_' + emp); return { ok:false, error:mailFailMsg(e) }; }
  logUser(emp, String(b.name||''), String(b.role||''), '', 'ขอ OTP ยืนยันอีเมลลงทะเบียน → ' + maskEmail(email));
  return { ok:true, to:maskEmail(email), ttl:PBS_OTP_TTL };
}
function regOtpOk(emp, email, code) {
  var cache = CacheService.getScriptCache(), key = 'rgotp_' + emp, raw = cache.get(key);
  if (!raw) return 'รหัส OTP หมดอายุหรือยังไม่ได้ขอ — กดขอรหัสใหม่';
  var o = JSON.parse(raw);
  if (o.e !== email || o.h !== otpHash(code, emp, email + '|reg')) {
    o.n = (o.n||0) + 1;
    if (o.n >= PBS_OTP_MAXTRY) { cache.remove(key); return 'กรอกรหัสผิดเกินกำหนด — กดขอรหัสใหม่'; }
    cache.put(key, JSON.stringify(o), PBS_OTP_TTL);
    return 'รหัส OTP ไม่ถูกต้อง (เหลือ ' + (PBS_OTP_MAXTRY - o.n) + ' ครั้ง)';
  }
  cache.remove(key); return '';
}

// เทียบรหัสอนุมัติ Admin แบบไม่สนช่องว่างหน้า/หลัง · ถ้าเป็นตัวเลขล้วนไม่สนเลข 0 นำหน้า (เซลล์ชีตที่เป็นตัวเลขทำ 0 นำหน้าหาย)
function adminCodeOk(input) {
  var a = String(input == null ? '' : input).replace(/[\s\u200b]/g, ''), s = String(getAdminSecret()).replace(/[\s\u200b]/g, '');
  if (!a || !s) return false;
  if (a === s) return true;
  if (/^\d+$/.test(a) && /^\d+$/.test(s)) return a.replace(/^0+/, '') === s.replace(/^0+/, '');
  return false;
}
function doRegister(b) {
  var emp  = String(b.emp||'').trim();
  var name = String(b.name||'').trim();
  var role = String(b.role||'').trim();
  var dept = String(b.dept||'').trim();
  var hub  = String(b.hub||'').trim();
  var pw   = role.toLowerCase().indexOf('admin') >= 0 ? String(b.pw||'') : genSecret();   // Admin ตั้งรหัสผ่านเอง · อื่นๆ ระบบสุ่มรหัสภายใน (login ด้วย OTP อีเมล)
  var office = officeInHub(String(b.office||'').trim(), canonHub(hub));   // กฟฟ. ในสังกัด (ไม่อยู่ในจุดร่วมงาน = ว่าง → ทั้งจุด)
  if (role.toLowerCase().indexOf('admin') >= 0) return { ok:false, error:'ไม่เปิดให้สมัคร Admin ผ่านหน้าเว็บ — ติดต่อ ผสอ.กวว.น.1 โทร 10130' };   // 24 ธ.ค. 2569: บัญชี Admin สร้างในชีตเท่านั้น
  if (!emp || !name || !pw) return { ok:false, error:'missing fields' };
  if (role.toLowerCase().indexOf('admin') >= 0 && pw.length < 4) return { ok:false, error:'รหัสผ่านต้องมีอย่างน้อย 4 ตัวอักษร' };
  // สมัครตำแหน่ง Admin ต้องกรอกรหัสอนุมัติ Admin ให้ตรง (กันไม่ให้ใครตั้งตัวเองเป็น Admin)
  if (role.toLowerCase().indexOf('admin') >= 0 && !adminCodeOk(b.adminCode)) {
    return { ok:false, error:'bad_admin_code' };
  }
  // สมัครตำแหน่ง ผซฟ. ต้องสังกัด ผซฟ. จริง (กันแผนกอื่นมาลงเพื่อดูข้อมูลลูกค้า)
  if (role.indexOf('ผซฟ') >= 0 && dept.indexOf('ผซฟ') < 0) {
    return { ok:false, error:'not_pszf' };
  }
  // สมัครตำแหน่ง กวว.(น1) (ดูข้อมูลอย่างเดียว) ต้องสังกัด กวว. จริง
  if (role.indexOf('กวว') >= 0 && dept.indexOf('กวว') < 0) return { ok:false, error:'not_kwk' };
  // สมัครตำแหน่ง ผบส. ต้องสังกัด ผบส. จริง
  var email = normEmail(b.email);
  if (role.indexOf('ผบส') >= 0 && dept.indexOf('ผบส') < 0) return { ok:false, error:'not_pbs' };
  if (role.indexOf('ผบส') >= 0 && !canonHub(hub)) return { ok:false, error:'need_hub' };   // ผบส. ต้องระบุจุดร่วมงานของตน (เห็น/ดาวน์โหลดเฉพาะจุดนี้)
  // ผบร./ผสน./ผมม. (ดูอย่างเดียว) ต้องเลือกจุดร่วมงานของตน → เห็นข้อมูลเต็มเฉพาะจุดนั้น
  if (/ผบร|ผบง|ผบค|ผสน|ผมม/.test(role) && !canonHub(hub)) return { ok:false, error:'need_hub' };
  // ผบส./ผบร./ผสน./ผมม. ห้ามเลือกจุดกลาง (กบล.กฟน.1) — กันได้สิทธิ์เห็นทุกจุดโดยบังเอิญ
  if ((/ผบร|ผบง|ผบค|ผสน|ผมม/.test(role) || role.indexOf('ผบส') >= 0) && canonHub(hub) === CENTRAL_HUB) return { ok:false, error:'hub_central' };
  // ผู้ลงทะเบียนที่ไม่ใช่ Admin ต้องยืนยันอีเมล @pea.co.th ด้วย OTP (แทนการรอ Admin อนุมัติ)
  var isAdmReg = role.toLowerCase().indexOf('admin') >= 0, needOtp = !isAdmReg;   // Admin: ตั้งรหัสผ่าน + รหัสอนุมัติ Admin (ไม่ใช้ OTP) · อื่นๆ: OTP อีเมล @pea.co.th
  if (needOtp) {
    if (!EMAIL_RE.test(email)) return { ok:false, error:'bad_email' };
    if (emailUsedByOther(emp, email)) return { ok:false, error:'อีเมลนี้ถูกผูกกับรหัสพนักงานอื่นแล้ว' };
    var upe = validUserPw(b.userPw, emp); if (upe) return { ok:false, error:upe };   // ผู้ใช้ตั้งรหัสผ่านตอนลงทะเบียน (ใช้เข้าครั้งต่อไป)
  }
  var sh = sheet(EMP_TAB);
  if (!sh) {  // สร้างแท็บพนักงานให้อัตโนมัติถ้ายังไม่มี
    sh = SpreadsheetApp.openById(SHEET_ID).insertSheet(EMP_TAB);
    sh.appendRow(['รหัสพนักงาน','ชื่อ-สกุล','ตำแหน่ง','สังกัด','จุดร่วมงาน','password']);
  }
  var data = sh.getDataRange().getValues();
  var h = data[0];
  function ensureCol(nm){ var i=colIndex(h,nm); if(i<0){ i=h.length; sh.getRange(1,i+1).setValue(nm); h.push(nm);} return i; }
  var iR = ensureCol('ตำแหน่ง');
  var iH = ensureCol('จุดร่วมงาน');
  var iE = colIndex(h,'รหัสพนักงาน'), iN = colIndex(h,'ชื่อ-สกุล'),
      iD = colIndex(h,'สังกัด'), iP = colIndex(h,'password');
  for (var r=1;r<data.length;r++){
    if (String(data[r][iE]).trim() === emp) return { ok:false, error:'exists' };
  }
  var isAdm = role.toLowerCase().indexOf('admin') >= 0;   // Admin ผ่านรหัสอนุมัติแล้ว → ใช้งานได้ทันที
  if (needOtp) { var oe = regOtpOk(emp, email, String(b.otp||'').trim()); if (oe) return { ok:false, error:oe, otpError:true }; }   // OTP ถูก = อนุมัติอัตโนมัติ
  var photoUrl = '';
  if (false) { try { photoUrl = saveRegPhoto(emp, name, b.photo); } catch (e) { return { ok:false, error:'บันทึกรูปถ่ายไม่สำเร็จ: '+e.message }; } }
  var iS = ensureCol(COL_ACC_STATUS), iPh = ensureCol(COL_ACC_PHOTO), iRd = ensureCol(COL_ACC_REGDATE), iOf = ensureCol(COL_EMP_OFFICE);
  if (iP < 0) iP = ensureCol('password');
  var row = []; for (var c=0;c<h.length;c++) row.push('');
  row[iE]=emp; row[iN]=name; row[iR]=role; row[iD]=dept; row[iH]=hub;
  if (!isAdm) {   // รหัสผ่านผู้ใช้ + จำเครื่องนี้ (เพิ่งยืนยัน OTP) 90 วัน
    var iU = ensureCol(COL_UPW), iTr = ensureCol(COL_TRUST); while (row.length < h.length) row.push('');
    row[iU] = makeHash(String(b.userPw||'')); var dh0 = devHash(emp, b.dev); row[iTr] = dh0 ? JSON.stringify(trustAdd([], dh0, Date.now())) : '';
  }
  if (email && !isAdm) { var iEm = ensureCol('อีเมล'); while (row.length < h.length) row.push(''); row[iEm] = email; }
  row[iP] = makeHash(pw);   // ไม่ต้องรอ Admin อนุมัติ (Admin ผ่านรหัสอนุมัติ · คนอื่นผ่าน OTP อีเมล)
  row[iS] = ACC_APPROVED; if (!isAdm) { row[ensureCol(COL_ACC_APPROVER)] = 'OTP อีเมล ' + email; row[ensureCol(COL_ACC_APPDATE)] = new Date(); } row[iPh] = photoUrl; row[iRd] = new Date(); row[iOf] = office;
  sh.appendRow(row);
  logUser(emp, name, role, hub, isAdm ? 'ลงทะเบียน (Admin)' : 'ลงทะเบียน — ยืนยันอีเมล OTP ' + maskEmail(email) + ' (ใช้งานได้ทันที)');   // ส่งอีเมลไม่สำเร็จ ไม่กระทบการลงทะเบียน
  var res = { ok:true, pending:false, msg:'', name:name, dept:dept, hub:hub, role:role, office:office };
  if (!isAdm) { var sess = genSecret(); sesPut(emp, sess); res.pw = sess; res.tok = issueTok(emp); }   // ยืนยันอีเมลด้วย OTP แล้ว → เข้าระบบได้ทันที (ไม่ต้องขอ OTP login ซ้ำ)
  return res;
}

// บันทึกรูปถ่ายผู้ลงทะเบียน (data URL base64) ลงโฟลเดอร์ย่อย → คืน URL ไฟล์ (ไม่แชร์สาธารณะ)
function saveRegPhoto(emp, name, dataUrl) {
  var m = String(dataUrl).match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
  if (!m) throw new Error('รูปแบบรูปไม่ถูกต้อง');
  var bytes = Utilities.base64Decode(m[2]);
  if (bytes.length > 3*1024*1024) throw new Error('รูปใหญ่เกิน 3 MB');
  var parent = DriveApp.getFolderById(PHOTO_FOLDER_ID), it = parent.getFoldersByName(REG_PHOTO_FOLDER);
  var folder = it.hasNext() ? it.next() : parent.createFolder(REG_PHOTO_FOLDER);
  var ext = m[1] === 'image/png' ? 'png' : m[1] === 'image/webp' ? 'webp' : 'jpg';
  var ts = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMdd_HHmmss');
  var f = folder.createFile(Utilities.newBlob(bytes, m[1], emp + '_' + ts + '.' + ext));
  f.setDescription('รูปถ่ายลงทะเบียน: ' + emp + ' ' + name);
  return f.getUrl();
}
function driveIdFromUrl(u) { var m = String(u||'').match(/[-\w]{25,}/); return m ? m[0] : ''; }

// Admin: รายชื่อบัญชีรออนุมัติ (+ ไม่อนุมัติ/อนุมัติล่าสุด) พร้อมรูปถ่าย (base64)
function doGetPendingUsers(b) {
  if (!isAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var sh = sheet(EMP_TAB); if (!sh) return { ok:true, rows:[] };
  var data = sh.getDataRange().getValues(), h = data[0];
  var iE = colIndex(h,'รหัสพนักงาน'), iN = colIndex(h,'ชื่อ-สกุล'), iR = colIndex(h,'ตำแหน่ง'), iD = colIndex(h,'สังกัด'), iH = colIndex(h,'จุดร่วมงาน'),
      iS = colIndex(h,COL_ACC_STATUS), iPh = colIndex(h,COL_ACC_PHOTO), iRd = colIndex(h,COL_ACC_REGDATE), iAp = colIndex(h,COL_ACC_APPROVER), iAd = colIndex(h,COL_ACC_APPDATE);
  var out = [], cnt = {};
  for (var q=1;q<data.length;q++){ var k=String(data[q][iE]||'').trim(); if (k) cnt[k]=(cnt[k]||0)+1; }   // นับรหัสซ้ำทั้งแท็บ (รวมบัญชีเดิม)
  for (var r=1;r<data.length;r++){
    var st = String(data[r][iS]||'') || 'บัญชีเดิม';   // บัญชีเดิม (ไม่มีสถานะ) แสดงด้วย (28 ธ.ค. 2569) เพื่อให้ Admin เห็นและแก้สิทธิ์ได้ทุกบัญชี · ไม่ส่งรหัสผ่าน/อีเมล
    var x = { emp:String(data[r][iE]||''), name:String(data[r][iN]||''), role:iR>=0?String(data[r][iR]||''):'', dept:iD>=0?String(data[r][iD]||''):'',
      hub:iH>=0?String(data[r][iH]||''):'', status:st, regDate:iRd>=0?String(data[r][iRd]||''):'', approver:iAp>=0?String(data[r][iAp]||''):'',
      appDate:iAd>=0?String(data[r][iAd]||''):'', photoUrl:iPh>=0?String(data[r][iPh]||''):'', photo:'',
      row:r+1, dup:cnt[String(data[r][iE]||'').trim()]||1 };   // row = เลขแถวในชีต (ใช้ลบแถวที่ซ้ำให้ตรงแถว)
    if (st === ACC_PENDING && x.photoUrl) {   // ส่งรูปเฉพาะบัญชีรออนุมัติ (ลดขนาด response)
      try { var bl = DriveApp.getFileById(driveIdFromUrl(x.photoUrl)).getBlob(); x.photo = 'data:' + bl.getContentType() + ';base64,' + Utilities.base64Encode(bl.getBytes()); } catch (e) {}
    }
    out.push(x);
  }
  return { ok:true, rows:out };
}

// Admin: อนุมัติ / ไม่อนุมัติ บัญชี
// ลบรายการลงทะเบียน (เช่น ข้อมูลซ้ำ) — Admin เท่านั้น · ระบุแถวด้วย row + รหัสพนักงาน + วันที่ลงทะเบียน ต้องตรงกันทั้งหมด (กันลบผิดแถวเมื่อแถวเลื่อน)
// ลบเฉพาะแถวที่ลงทะเบียนผ่านระบบ (มีสถานะบัญชี) · รูปถ่ายย้ายไปถังขยะ Drive ถ้าไม่มีแถวอื่นใช้รูปเดียวกัน · บันทึก log พร้อมเหตุผล
// Admin ออกรหัสชั่วคราวให้ผู้ใช้ (ตอนโควตา OTP เต็ม) — 28 ธ.ค. 2569: 30 นาที · ใช้ได้ครั้งเดียว · ไม่ให้ออกกับ Admin · รหัสแสดงให้ Admin เห็นครั้งเดียว (เก็บเฉพาะ hash)
var TMP_LOGIN_SEC = 1800;
function doIssueTempLogin(b) {
  if (!isAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var target = String(b.target||'').trim(); if (!target) return { ok:false, error:'ระบุรหัสพนักงาน' };
  var a = acctByEmp(target); if (!a || a.pending || a.rejected) return { ok:false, error:'ไม่พบบัญชีที่อนุมัติแล้ว' };
  var inf = acctInfo(a); if (isAdminRole(inf.role)) return { ok:false, error:'ไม่ออกรหัสชั่วคราวให้บัญชี Admin' };
  var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', code = '', u = Utilities.getUuid().replace(/-/g,'');
  for (var i=0;i<10;i++) code += chars.charAt(parseInt(u.substr(i*3,3), 16) % chars.length);
  CacheService.getScriptCache().put('tmplogin_' + target, sha256Hex('tmp|' + target + '|' + code), TMP_LOGIN_SEC);
  logUser(b.emp, b.name, 'Admin', '', 'ออกรหัสชั่วคราวให้ ' + target + ' (' + inf.name + ') อายุ ' + (TMP_LOGIN_SEC/60) + ' นาที · ใช้ได้ครั้งเดียว');
  return { ok:true, code:code, minutes:TMP_LOGIN_SEC/60, name:inf.name };
}
// Admin เพิ่มผู้ใช้ + ให้สิทธิ์ทันที (28 ธ.ค. 2569) — สถานะ "อนุมัติแล้ว" · ไม่ตั้งรหัสผ่านให้ (ผู้ใช้เข้าครั้งแรกด้วย OTP อีเมล @pea.co.th แล้วตั้งรหัสผ่านเอง)
// ห้ามเพิ่มตำแหน่ง Admin ทางนี้ · กฎจุดร่วมงานเหมือนการลงทะเบียนเอง · รหัสซ้ำ/อีเมลซ้ำปฏิเสธ
function doAdminAddUser(b) {
  if (!isAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var emp = String(b.target||'').trim(), name = String(b.fullName||'').trim(), role = String(b.role||'').trim(), dept = String(b.dept||'').trim(), hubIn = String(b.hub||'').trim();
    var email = normEmail(b.email), reason = String(b.reason||'').slice(0,200);
    if (!emp || !name || !role) return { ok:false, error:'กรอกรหัสพนักงาน ชื่อ-สกุล และตำแหน่งให้ครบ' };
    if (role.toLowerCase().indexOf('admin') >= 0) return { ok:false, error:'เพิ่มตำแหน่ง Admin ผ่านหน้านี้ไม่ได้' };
    var hub = ''; if (hubIn) { hub = canonHub(hubIn); if (!hub) return { ok:false, error:'ไม่รู้จักจุดร่วมงาน "' + hubIn + '"' }; }
    if (/ผบร|ผบง|ผบค|ผสน|ผมม/.test(role) || role.indexOf('ผบส') >= 0) {
      if (!hub) return { ok:false, error:'ตำแหน่งนี้ต้องระบุจุดร่วมงาน' };
      if (hub === CENTRAL_HUB) return { ok:false, error:'ตำแหน่งนี้เลือกจุดกลาง (กบล.กฟน.1) ไม่ได้' };
    }
    if (email) {
      if (!EMAIL_RE.test(email)) return { ok:false, error:'อีเมลต้องเป็น @pea.co.th' };
      if (emailUsedByOther(emp, email)) return { ok:false, error:'อีเมลนี้ถูกผูกกับรหัสพนักงานอื่นแล้ว' };
    }
    var office = officeInHub(String(b.office||'').trim(), hub);
    var sh = sheet(EMP_TAB); if (!sh) return { ok:false, error:'ไม่พบแท็บ '+EMP_TAB };
    var data = sh.getDataRange().getValues(), h = data[0];
    function ensureCol(nm){ var i=colIndex(h,nm); if(i<0){ i=h.length; sh.getRange(1,i+1).setValue(nm); h.push(nm);} return i; }
    var iE = colIndex(h,'รหัสพนักงาน'); if (iE < 0) return { ok:false, error:'ไม่พบคอลัมน์ รหัสพนักงาน' };
    for (var r=1;r<data.length;r++) if (String(data[r][iE]).trim() === emp) return { ok:false, error:'รหัสพนักงานนี้มีอยู่แล้ว (ใช้ปุ่ม ✏️ แก้ไขแทน)' };
    var iN = ensureCol('ชื่อ-สกุล'), iR = ensureCol('ตำแหน่ง'), iD = ensureCol('สังกัด'), iH = ensureCol('จุดร่วมงาน'), iP = ensureCol('password');
    var iS = ensureCol(COL_ACC_STATUS), iRd = ensureCol(COL_ACC_REGDATE), iAp = ensureCol(COL_ACC_APPROVER), iAd = ensureCol(COL_ACC_APPDATE), iOf = ensureCol(COL_EMP_OFFICE);
    var iEm = email ? ensureCol('อีเมล') : -1;
    var row = []; for (var c=0;c<h.length;c++) row.push('');
    row[iE]=emp; row[iN]=name; row[iR]=role; row[iD]=dept; row[iH]=hub; row[iP]=makeHash(genSecret()); row[iS]=ACC_APPROVED; row[iRd]=new Date();
    row[iAp]='Admin เพิ่มให้ ' + String(b.name||b.emp||''); row[iAd]=new Date(); row[iOf]=office; if (iEm >= 0) row[iEm]=email;
    sh.appendRow(row);
    logUser(b.emp, b.name, 'Admin', '', 'เพิ่มผู้ใช้ ' + emp + ' (' + name + ') · ' + role + ' · ' + (hub||'-') + ' · สังกัด ' + (dept||'-') + ' · เหตุผล: ' + (reason||'-'));
    return { ok:true };
  } finally { lock.releaseLock(); }
}
// Admin แก้ไข สังกัด(แผนก)/ตำแหน่ง/จุดร่วมงาน ของบัญชีที่ลงทะเบียนผ่านระบบ (28 ธ.ค. 2569)
// ห้ามตั้งเป็น Admin และห้ามแก้บัญชี Admin ผ่านทางนี้ · จุดร่วมงานต้องอยู่ในรายชื่อจุดที่ระบบรู้จัก · ตรวจแถวซ้ำด้วยเลขแถว+รหัส+วันลงทะเบียน (เหมือนการลบ)
function doEditUser(b) {
  if (!isAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = sheet(EMP_TAB); if (!sh) return { ok:false, error:'ไม่พบแท็บ '+EMP_TAB };
    var data = sh.getDataRange().getValues(), h = data[0];
    var iE = colIndex(h,'รหัสพนักงาน'), iN = colIndex(h,'ชื่อ-สกุล'), iR = colIndex(h,'ตำแหน่ง'), iD = colIndex(h,'สังกัด'), iH = colIndex(h,'จุดร่วมงาน'), iS = colIndex(h,COL_ACC_STATUS), iRd = colIndex(h,COL_ACC_REGDATE);
    var row = Number(b.row), target = String(b.target||'').trim();
    if (!(row >= 2 && row <= data.length)) return { ok:false, error:'ไม่พบแถวที่ระบุ — โหลดรายชื่อใหม่แล้วลองอีกครั้ง' };
    var d = data[row-1];
    if (String(d[iE]||'').trim() !== target) return { ok:false, error:'ข้อมูลแถวเปลี่ยนไปแล้ว — โหลดรายชื่อใหม่แล้วลองอีกครั้ง' };
    if (iRd >= 0 && String(d[iRd]||'') !== String(b.regDate||'')) return { ok:false, error:'ข้อมูลแถวเปลี่ยนไปแล้ว — โหลดรายชื่อใหม่แล้วลองอีกครั้ง' };
    var oldRole = iR>=0 ? String(d[iR]||'') : '';
    if (oldRole.toLowerCase().indexOf('admin') >= 0) return { ok:false, error:'ไม่แก้บัญชี Admin ผ่านหน้านี้' };
    var role = String(b.role||'').trim(), dept = String(b.dept||'').trim(), hubIn = String(b.hub||'').trim();
    if (!role) return { ok:false, error:'ต้องระบุตำแหน่ง' };
    if (role.toLowerCase().indexOf('admin') >= 0) return { ok:false, error:'ตั้งตำแหน่ง Admin ผ่านหน้านี้ไม่ได้' };
    var hub = '';
    if (hubIn) { hub = canonHub(hubIn); if (!hub) return { ok:false, error:'ไม่รู้จักจุดร่วมงาน "' + hubIn + '"' }; }
    if (/ผบร|ผบง|ผบค|ผสน|ผมม/.test(role) || role.indexOf('ผบส') >= 0) {
      if (!hub) return { ok:false, error:'ตำแหน่งนี้ต้องระบุจุดร่วมงาน' };
      if (hub === CENTRAL_HUB) return { ok:false, error:'ตำแหน่งนี้เลือกจุดกลาง (กบล.กฟน.1) ไม่ได้' };
    }
    var chg = [];
    function setv(i, nm, v){ if (i < 0) return; var old = String(d[i]||''); if (old === v) return; sh.getRange(row, i+1).setValue(v); chg.push(nm + ': ' + (old||'-') + ' → ' + (v||'-')); }
    setv(iR,'ตำแหน่ง',role); setv(iD,'สังกัด',dept); setv(iH,'จุดร่วมงาน',hub);
    if (!chg.length) return { ok:true, changed:0 };
    logUser(b.emp, b.name, 'Admin', '', 'แก้ไขบัญชี ' + target + ' (' + String(iN>=0?d[iN]:'') + ') · ' + chg.join(' · ') + ' · เหตุผล: ' + String(b.reason||'-').slice(0,200));
    return { ok:true, changed:chg.length };
  } finally { lock.releaseLock(); }
}
function doDeleteUser(b) {
  if (!isAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = sheet(EMP_TAB); if (!sh) return { ok:false, error:'ไม่พบแท็บ '+EMP_TAB };
    var data = sh.getDataRange().getValues(), h = data[0];
    var iE = colIndex(h,'รหัสพนักงาน'), iN = colIndex(h,'ชื่อ-สกุล'), iS = colIndex(h,COL_ACC_STATUS), iPh = colIndex(h,COL_ACC_PHOTO), iRd = colIndex(h,COL_ACC_REGDATE);
    var row = Number(b.row), target = String(b.target||'').trim();
    if (!(row >= 2 && row <= data.length)) return { ok:false, error:'ไม่พบแถวที่ระบุ — โหลดรายชื่อใหม่แล้วลองอีกครั้ง' };
    var d = data[row-1];
    if (String(d[iE]||'').trim() !== target) return { ok:false, error:'ข้อมูลแถวเปลี่ยนไปแล้ว — โหลดรายชื่อใหม่แล้วลองอีกครั้ง' };
    if (iRd >= 0 && String(d[iRd]||'') !== String(b.regDate||'')) return { ok:false, error:'ข้อมูลแถวเปลี่ยนไปแล้ว — โหลดรายชื่อใหม่แล้วลองอีกครั้ง' };
    if (iS < 0 || !String(d[iS]||'')) return { ok:false, error:'ลบได้เฉพาะรายการที่ลงทะเบียนผ่านระบบ (บัญชีเดิมให้แก้ในชีตโดยตรง)' };
    if (target === String(b.emp||'').trim()) return { ok:false, error:'ลบบัญชีของตัวเองไม่ได้' };
    var name = iN>=0 ? String(d[iN]||'') : '', photo = iPh>=0 ? String(d[iPh]||'') : '';
    sh.deleteRow(row);
    if (photo) {
      var shared = false; for (var r=1;r<data.length;r++){ if (r !== row-1 && String(data[r][iPh]||'') === photo) { shared = true; break; } }
      if (!shared) { try { DriveApp.getFileById(driveIdFromUrl(photo)).setTrashed(true); } catch (e) {} }
    }
    logUser(b.emp, b.name, 'Admin', '', 'ลบรายการลงทะเบียน: ' + target + ' (' + name + ') แถว ' + row + ' · เหตุผล: ' + String(b.reason||'-').slice(0,200));
    return { ok:true };
  } finally { lock.releaseLock(); }
}
function doApproveUser(b) {
  if (!isAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var target = String(b.target||'').trim(), approve = b.decision === 'approve';
  var sh = sheet(EMP_TAB); if (!sh) return { ok:false, error:'ไม่พบแท็บ '+EMP_TAB };
  var data = sh.getDataRange().getValues(), h = data[0];
  function ensureCol(nm){ var i=colIndex(h,nm); if(i<0){ i=h.length; sh.getRange(1,i+1).setValue(nm); h.push(nm);} return i; }
  var iE = colIndex(h,'รหัสพนักงาน'), iN = colIndex(h,'ชื่อ-สกุล'), iP = colIndex(h,'password'),
      iS = ensureCol(COL_ACC_STATUS), iAp = ensureCol(COL_ACC_APPROVER), iAd = ensureCol(COL_ACC_APPDATE);
  var only = Number(b.row) >= 2 && Number(b.row) <= data.length && String(data[Number(b.row)-1][iE]).trim() === target ? Number(b.row)-1 : -1;   // มีเลขแถว = อนุมัติแถวนั้น (กรณีรหัสซ้ำ)
  for (var r=1;r<data.length;r++){
    if (only >= 0 && r !== only) continue;
    if (String(data[r][iE]).trim() !== target) continue;
    var pw = String(data[r][iP]==null?'':data[r][iP]), raw = pw.indexOf(PENDING_PREFIX)===0 ? pw.slice(PENDING_PREFIX.length) : pw;
    sh.getRange(r+1, iP+1).setValue(approve ? raw : PENDING_PREFIX + raw);
    sh.getRange(r+1, iS+1).setValue(approve ? ACC_APPROVED : ACC_REJECTED);
    sh.getRange(r+1, iAp+1).setValue(String(b.name||b.emp||''));
    sh.getRange(r+1, iAd+1).setValue(new Date());
    logUser(b.emp, b.name, 'Admin', '', (approve ? 'อนุมัติบัญชี: ' : 'ไม่อนุมัติบัญชี: ') + target + ' (' + String(data[r][iN]||'') + ')');
    return { ok:true, status: approve ? ACC_APPROVED : ACC_REJECTED };
  }
  return { ok:false, error:'ไม่พบรหัสพนักงาน '+target };
}

// ข้อความแถบวิ่ง — อ่าน (สาธารณะ)
function doGetTicker() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var t = ss.getSheetByName(TICKER_TAB);
  if (!t) { t = ss.insertSheet(TICKER_TAB); t.getRange('A1').setValue('ยินดีต้อนรับสู่ระบบ PPIM Solar ภาคประชาชน ปี 2569 · การไฟฟ้าส่วนภูมิภาค เขต 1 (ภาคเหนือ)'); }
  return { ok:true, text: String(t.getRange('A1').getValue()||'') };
}
// ข้อความแถบวิ่ง — แก้ไข (เฉพาะ Admin)
function doSetTicker(b) {
  if (!isAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var t = ss.getSheetByName(TICKER_TAB) || ss.insertSheet(TICKER_TAB);
  t.getRange('A1').setValue(String(b.text||''));
  logUser(b.emp, b.name, 'Admin', '', 'แก้ไขข้อความแถบวิ่ง');
  return { ok:true };
}
// ตรวจสิทธิ์ Admin (ไม่บันทึก log)

// บันทึกการดาวน์โหลดไฟล์งานสับเปลี่ยนมิเตอร์ — ใช้ข้อมูลผู้ใช้จากทะเบียน (ไม่เชื่อค่าที่หน้าเว็บส่งมา) · ไม่มี API อ่านกลับ
function doLogDownload(b) {
  var sh = sheet(EMP_TAB); if (!sh) return { ok:false, error:'forbidden' };
  var data = sh.getDataRange().getValues(), h = data[0];
  var iE = colIndex(h,'รหัสพนักงาน'), iP = colIndex(h,'password'), iN = colIndex(h,'ชื่อ-สกุล'), iR = colIndex(h,'ตำแหน่ง'), iH = colIndex(h,'จุดร่วมงาน');
  var u = null;
  for (var r=1;r<data.length;r++){
    if (String(data[r][iE]).trim() === String(b.emp||'').trim() && pwMatchE(data[r][iE], data[r][iP], b.pw)) {
      u = { emp:String(data[r][iE]), name:String(data[r][iN]||''), role:iR>=0?String(data[r][iR]||''):'', hub:empHub(data[r], h) };
      var of = empOffice(data[r], h, canonHub(u.hub)); if (of) u.hub += ' › ' + of;   // log ระบุ กฟฟ. ในสังกัดด้วย
      break;
    }
  }
  if (!u) return { ok:false, error:'forbidden' };
  var reqs = (b.reqs instanceof Array) ? b.reqs.map(String).slice(0, 2000) : [];
  var ss = SpreadsheetApp.openById(SHEET_ID), lg = ss.getSheetByName(DL_LOG_TAB);
  if (!lg) { lg = ss.insertSheet(DL_LOG_TAB); lg.appendRow(['เวลา','รหัสพนักงาน','ชื่อ-สกุล','ตำแหน่ง','จุดร่วมงาน (ทะเบียน)','ขอบเขตที่ดาวน์โหลด','จำนวนรายการ','ชื่อไฟล์','เลขที่คำขอ']); }
  lg.appendRow([ new Date(), u.emp, u.name, u.role, u.hub, String(b.scope||'').slice(0,200), reqs.length, String(b.file||'').slice(0,200), reqs.join(', ').slice(0, 45000) ]);
  return { ok:true };
}

// Admin: อ่าน log การดาวน์โหลด (ล่าสุด 1,000 รายการ)
function doGetDownloadLogs(b) {
  if (!isAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var lg = sheet(DL_LOG_TAB); if (!lg) return { ok:true, rows:[] };
  var d = lg.getDataRange().getValues();
  return { ok:true, rows: d.slice(1).slice(-1000).map(function(x){
    return { time:String(x[0]), emp:String(x[1]), name:String(x[2]), role:String(x[3]), hub:String(x[4]), scope:String(x[5]), n:Number(x[6])||0, file:String(x[7]), reqs:String(x[8]||'') };
  }) };
}

// อ่านค่าทั้งชีต → {headers, rows} (แปลงวันที่เป็นสตริง เพื่อให้ frontend parse ได้)
function readSheetValues(ss, tabName) {
  var sh = tabName ? ss.getSheetByName(tabName) : ss.getSheets()[0];
  if (!sh) return { headers:[], rows:[] };
  var vals = sh.getDataRange().getValues();
  if (!vals.length) return { headers:[], rows:[] };
  var headers = vals[0].map(function(x){ return String(x).trim(); });
  var tz = Session.getScriptTimeZone();
  var rows = [];
  for (var r=1;r<vals.length;r++){
    rows.push(vals[r].map(function(c){
      if (c instanceof Date) return Utilities.formatDate(c, tz, 'yyyy-MM-dd HH:mm:ss');
      return (c===null||c===undefined) ? '' : String(c);
    }));
  }
  return { headers:headers, rows:rows };
}

// ส่งข้อมูลทั้ง 2 ชีตให้ dashboard (ต้อง login ก่อน) — แทนการอ่าน gviz ตรงๆ เพื่อให้ชีตเป็น private ได้
function doGetData(b) {
  // อ่านข้อมูลภาพรวมได้โดยไม่ต้อง login (ภาพรวม/SLA/กราฟ ดูได้เลย) — ชีตยังเป็น private ได้เพราะอ่านผ่าน Apps Script
  // PDPA: ไม่ login → ปิดบังข้อมูลส่วนบุคคลทุกแถว · ผมต. จุดร่วมงานทั่วไป → เห็นเต็มเฉพาะแถวในจุดร่วมงานตัวเอง (แถวอื่นปิดบัง)
  //       Admin / ผซฟ. / จุดกลาง กบล.กฟน.1 → เห็นเต็มทุกแถว · สิทธิ์อ่านจากทะเบียนพนักงาน (ไม่เชื่อค่าที่หน้าเว็บส่งมา)
  var u = (b && b.emp) ? getAuthUser(b.emp, b.pw) : null;
  var main = readSheetValues(SpreadsheetApp.openById(SHEET_ID), MAIN_TAB);
  var sla;
  try { sla = readSheetValues(SpreadsheetApp.openById(SLA_SHEET_ID), null); }
  catch(e){ sla = { headers:[], rows:[] }; }
  var scope = dataScope(u);   // 'all' | 'none' | ชื่อจุดร่วมงาน
  if (u && scope !== 'none') logDataView(u, b.emp);
  if (scope !== 'all') { maskPii(main, scope); maskPii(sla, scope); }
  var tax02 = readTax02();   // แท็บ PPIM02-1 (ติด tag Solar ภาษี ต้องดำเนินการ) — เลขคำขอ+สถานะเท่านั้น
  // เวลาที่ข้อมูลในชีตมีการเปลี่ยนแปลงล่าสุด (เวลาแก้ไขไฟล์ใน Drive ไม่ใช่นาฬิกาเครื่องผู้ดู) — เป็น ms ; ดึงไม่ได้ = 0
  var mainAt = 0, slaAt = 0;
  try { mainAt = DriveApp.getFileById(SHEET_ID).getLastUpdated().getTime(); } catch(e){}
  try { slaAt = DriveApp.getFileById(SLA_SHEET_ID).getLastUpdated().getTime(); } catch(e){}
  return { ok:true, main:main, sla:sla, tax02:tax02, mainAt:mainAt, slaAt:slaAt, dataAt:Math.max(mainAt, slaAt), masked: scope !== 'all', scope: scope === 'all' ? 'all' : (scope === 'none' ? 'none' : 'hub'), hub: (scope !== 'all' && scope !== 'none') ? scope : '' };
}
// อ่านแท็บ PPIM02-1 (ขอขายไฟ · Solar ภาษี ที่ต้องดำเนินการทั้งหมด) → [[เลขคำขอ, สถานะภาษี, สถานะคำขอ], ...] · เฉพาะเลขคำขอ/สถานะ ไม่มีข้อมูลส่วนบุคคล
// หาคอลัมน์ตามหัวตาราง/รูปแบบข้อมูล: เลขคำขอ = คอลัมน์ที่ค่าขึ้นต้น PPIM · ภาษี = หัว "Solar ภาษี" · สถานะ = หัว "สถานะคำขอ" · แคช 10 นาที · อ่านไม่ได้ (ไม่มีสิทธิ์/ไม่มีแท็บ) → ok:false ไม่ทำให้ dashboard ล้ม
function readTax02() {
  var cache = CacheService.getScriptCache(), hit = cache.get('tax02_v1');
  if (hit) { try { return JSON.parse(hit); } catch(e){} }
  var out;
  try {
    var sh = SpreadsheetApp.openById(TAX_SHEET_ID).getSheetByName(TAX_TAB);
    if (!sh) return { ok:false, error:'ไม่พบแท็บ ' + TAX_TAB };
    var v = sh.getDataRange().getValues();
    if (v.length < 2) return { ok:true, rows:[] };
    var h = v[0].map(function(x){ return String(x).replace(/\s+/g,''); }), iR = -1, iT = -1, iS = -1, c, r;
    for (c=0;c<h.length && iR<0;c++){ var n=0; for (r=1;r<Math.min(v.length,40);r++) if (/^PPIM/i.test(String(v[r][c]).trim())) n++; if (n >= 3) iR = c; }
    for (c=0;c<h.length;c++){ if (iT<0 && h[c].indexOf('Solarภาษี') === 0) iT = c; if (iS<0 && h[c].indexOf('สถานะคำขอ') === 0) iS = c; }
    if (iR < 0) return { ok:false, error:'ไม่พบคอลัมน์เลขคำขอ PPIM ในแท็บ ' + TAX_TAB };
    var rows = [];
    for (r=1;r<v.length;r++){
      var no = String(v[r][iR]||'').trim().toUpperCase(); if (!/^PPIM/.test(no)) continue;
      rows.push([no, iT>=0 ? String(v[r][iT]||'').trim() : '', iS>=0 ? String(v[r][iS]||'').trim() : '']);
    }
    out = { ok:true, rows:rows, taxCol: iT>=0, at: new Date().getTime() };
  } catch(e) { return { ok:false, error:String(e && e.message || e) }; }
  try { cache.put('tax02_v1', JSON.stringify(out), 600); } catch(e){}
  return out;
}
// ผู้ใช้ที่ login ถูกต้อง (บัญชีรออนุมัติ pwMatch ไม่ผ่าน → null)
function getAuthUser(emp, pw) {
  var sh = sheet(EMP_TAB); if (!sh) return null;
  var data = sh.getDataRange().getValues(), h = data[0];
  var iE = colIndex(h,'รหัสพนักงาน'), iP = colIndex(h,'password'), iR = colIndex(h,'ตำแหน่ง'), iH = colIndex(h,'จุดร่วมงาน');
  for (var r=1;r<data.length;r++){
    if (String(data[r][iE]).trim() === String(emp||'').trim() && pwMatchE(data[r][iE], data[r][iP], pw))
      return { role: iR>=0 ? String(data[r][iR]||'') : '', hub: empHub(data[r], h), name: colIndex(h,'ชื่อ-สกุล')>=0 ? String(data[r][colIndex(h,'ชื่อ-สกุล')]||'') : '' };
  }
  return null;
}
function dataScope(u) {
  if (!u) return 'none';
  var rl = String(u.role||'');
  // นโยบาย (ผู้ใช้กำหนด 17 ธ.ค. 2569): ทุกคนที่ login (รหัสพนักงาน + OTP / Admin) เห็นรายละเอียดเต็ม "เฉพาะจุดร่วมงานของตน" · จุดอื่นปิดบังตาม PDPA
  // เห็นทุกจุด = Admin / ผซฟ. / กวว.(น1) / พนักงานจุดกลาง กบล.กฟน.1 · ไม่ login = ปิดบังทั้งหมด (ทุกการเปิดดูข้อมูลเต็มถูกบันทึก log — logDataView)
  if (rl.toLowerCase().indexOf('admin') >= 0 || rl.indexOf('ผซฟ') >= 0 || rl.indexOf('กวว') >= 0) return 'all';
  var hub = canonHub(u.hub) || '';
  if (hub === CENTRAL_HUB) return 'all';
  return hub || 'none';   // บัญชีไม่มีจุดร่วมงาน → ปิดบังทั้งหมด
}
// log การเปิดดูข้อมูลเต็ม (1 ครั้งต่อรหัส ต่อ 30 นาที — กันรีเฟรชถี่ๆ ทำให้ log ท่วม)
function logDataView(u, emp) {
  try {
    var cache = CacheService.getScriptCache(), k = 'dv_' + String(emp).trim();
    if (cache.get(k)) return;
    cache.put(k, '1', 1800);
    logUser(emp, u.name, u.role, u.hub, 'เปิดดูข้อมูลรายละเอียด (' + (dataScope(u) === 'all' ? 'ทุกจุดร่วมงาน' : 'จุด ' + dataScope(u)) + ')');
  } catch (e) {}
}

// ===== จุดร่วมงานของแต่ละแถว (ตรรกะเดียวกับ reqHub()/canonHub() ใน index.html — แก้ที่หนึ่งต้องแก้อีกที่) =====
var HUB_LIST = ['กบล.กฟน.1','กฟจ.เชียงราย','กฟจ.เชียงใหม่','กฟส.เมืองเชียงใหม่ 2','กฟจ.พะเยา','กฟจ.ลำปาง','กฟจ.ลำพูน','กฟจ.แม่ฮ่องสอน','กฟส.เกาะคา','กฟส.จอมทอง','กฟส.เทิง','กฟส.ฝาง','กฟส.พาน','กฟส.แม่ริม','กฟส.แม่สาย','กฟส.สันกำแพง','กฟส.สันทราย','กฟส.สันป่าตอง','กฟส.หางดง'];
var DEFAULT_HUB_MAP = {
  'กฟจ.พะเยา':'กฟจ.พะเยา','กฟย.แม่กา':'กฟจ.พะเยา','กฟส.จุน':'กฟจ.พะเยา','กฟส.เชียงคำ':'กฟจ.พะเยา',
  'กฟส.เชียงม่วน':'กฟจ.พะเยา','กฟส.ดอกคำใต้':'กฟจ.พะเยา','กฟส.ปง':'กฟจ.พะเยา','กฟส.ภูกามยาว':'กฟจ.พะเยา',
  'กฟส.ภูซาง':'กฟจ.พะเยา','กฟส.แม่ใจ':'กฟจ.พะเยา',
  'กฟจ.แม่ฮ่องสอน':'กฟจ.แม่ฮ่องสอน','กฟส.กัลยาณิวัฒนา':'กฟจ.แม่ฮ่องสอน','กฟส.ขุนยวม':'กฟจ.แม่ฮ่องสอน',
  'กฟส.ปางมะผ้า':'กฟจ.แม่ฮ่องสอน','กฟส.ปาย':'กฟจ.แม่ฮ่องสอน','กฟส.แม่ลาน้อย':'กฟจ.แม่ฮ่องสอน',
  'กฟส.แม่สะเรียง':'กฟจ.แม่ฮ่องสอน','กฟส.สบเมย':'กฟจ.แม่ฮ่องสอน',
  'กฟน.1':'กฟน.1',
  'กฟส.เกาะคา':'กฟส.เกาะคา','กฟส.เถิน':'กฟส.เกาะคา','กฟส.แม่ทะ':'กฟส.เกาะคา','กฟส.แม่พริก':'กฟส.เกาะคา',
  'กฟส.สบปราบ':'กฟส.เกาะคา','กฟส.เสริมงาม':'กฟส.เกาะคา','กฟส.ห้างฉัตร':'กฟส.เกาะคา',
  'กฟส.จอมทอง':'กฟส.จอมทอง','กฟส.ดอยเต่า':'กฟส.จอมทอง','กฟส.ดอยหล่อ':'กฟส.จอมทอง','กฟส.แม่แจ่ม':'กฟส.จอมทอง',
  'กฟส.อมก๋อย':'กฟส.จอมทอง','กฟส.ฮอด':'กฟส.จอมทอง','กฟต.บ่อหลวง':'กฟส.จอมทอง',
  'กฟจ.เชียงราย':'กฟจ.เชียงราย','กฟต.ห้วยสัก':'กฟจ.เชียงราย','กฟส.นางแล':'กฟจ.เชียงราย',
  'กฟส.เวียงชัย':'กฟจ.เชียงราย','กฟส.เวียงเชียงรุ้ง':'กฟจ.เชียงราย',
  'กฟส.ขุนตาล':'กฟส.เทิง','กฟส.เชียงของ':'กฟส.เทิง','กฟส.เทิง':'กฟส.เทิง','กฟส.พญาเม็งราย':'กฟส.เทิง','กฟส.เวียงแก่น':'กฟส.เทิง',
  'กฟส.ไชยปราการ':'กฟส.ฝาง','กฟส.ฝาง':'กฟส.ฝาง','กฟส.แม่อาย':'กฟส.ฝาง',
  'กฟส.ป่าแดด':'กฟส.พาน','กฟส.พาน':'กฟส.พาน','กฟส.แม่ลาว':'กฟส.พาน','กฟส.แม่สรวย':'กฟส.พาน','กฟส.เวียงป่าเป้า':'กฟส.พาน',
  'กฟจ.เชียงใหม่':'กฟจ.เชียงใหม่','กฟส.สารภี':'กฟจ.เชียงใหม่',
  'กฟจ.เชียงใหม่ 2':'กฟส.เมืองเชียงใหม่ 2','กฟส.เมืองเชียงใหม่ 2':'กฟส.เมืองเชียงใหม่ 2','กฟส.ดอยสะเก็ด':'กฟส.เมืองเชียงใหม่ 2',
  'กฟต.ป่าแป๋':'กฟส.แม่ริม','กฟส.เชียงดาว':'กฟส.แม่ริม','กฟส.แม่แตง':'กฟส.แม่ริม','กฟส.แม่ริม':'กฟส.แม่ริม',
  'กฟส.เวียงแหง':'กฟส.แม่ริม',
  'กฟต.แม่สลองนอก':'กฟส.แม่สาย','กฟบ.เทอดไทย':'กฟส.แม่สาย','กฟฟ.ดอยตุง':'กฟส.แม่สาย','กฟส.ดอยหลวง':'กฟส.แม่สาย',
  'กฟส.แม่ฟ้าหลวง':'กฟส.แม่สาย','กฟส.เชียงแสน':'กฟส.แม่สาย','กฟส.แม่จัน':'กฟส.แม่สาย','กฟส.แม่สาย':'กฟส.แม่สาย',
  'กฟจ.ลำปาง':'กฟจ.ลำปาง','กฟต.พบชส.':'กฟจ.ลำปาง','กฟส.งาว':'กฟจ.ลำปาง','กฟส.แจ้ห่ม':'กฟจ.ลำปาง',
  'กฟส.เมืองปาน':'กฟจ.ลำปาง','กฟส.แม่เมาะ':'กฟจ.ลำปาง','กฟส.วังเหนือ':'กฟจ.ลำปาง',
  'กฟจ.ลำพูน':'กฟจ.ลำพูน','กฟต.นครเจดีย์':'กฟจ.ลำพูน','กฟส.ป่าซาง':'กฟจ.ลำพูน','กฟส.ทุ่งหัวช้าง':'กฟจ.ลำพูน',
  'กฟส.บ้านธิ':'กฟจ.ลำพูน','กฟส.บ้านโฮ่ง':'กฟจ.ลำพูน','กฟส.แม่ทา':'กฟจ.ลำพูน','กฟส.ลี้':'กฟจ.ลำพูน',
  'กฟส.เวียงหนองล่อง':'กฟจ.ลำพูน','กฟส.แม่ตืน':'กฟจ.ลำพูน',
  'กฟส.แม่ออน':'กฟส.สันกำแพง','กฟส.สันกำแพง':'กฟส.สันกำแพง',
  'กฟส.พร้าว':'กฟส.สันทราย','กฟส.สันทราย':'กฟส.สันทราย','กฟส.สันทราย':'กฟส.สันทราย',
  'กฟส.แม่วาง':'กฟส.สันป่าตอง','กฟส.สันป่าตอง':'กฟส.สันป่าตอง',
  'กฟส.หางดง':'กฟส.หางดง','กฟส.สะเมิง':'กฟส.หางดง'
};
function hubKey(s) { return String(s||'').replace(/^กฟ[จอสฟน]\.?\s*/,'').replace(/\s+/g,'').replace(/^เมือง(?=เชียงใหม่|เชียงราย|ลำพูน|ลำปาง|พะเยา|แม่ฮ่องสอน)/,'').trim(); }
function canonHub(s) { var k = hubKey(s); if (!k) return ''; for (var i=0;i<HUB_LIST.length;i++) if (hubKey(HUB_LIST[i]) === k) return HUB_LIST[i]; return ''; }
// หาคอลัมน์ area / areaCheck / hub ตามชื่อหัว (ลำดับคำค้นเดียวกับ FIELDS ใน index.html)
function hubCols(headers) {
  var norm = function(x){ return String(x||'').toLowerCase().replace(/\s+/g,''); };
  var H = headers.map(norm), used = {};
  function find(kws) {
    var modes = ['eq','start','inc'];
    for (var m=0;m<3;m++) for (var k=0;k<kws.length;k++) { var q = norm(kws[k]);
      for (var i=0;i<H.length;i++) { if (used[i]) continue;
        if ((modes[m]==='eq' && H[i]===q) || (modes[m]==='start' && H[i].indexOf(q)===0) || (modes[m]==='inc' && H[i].indexOf(q)>=0)) { used[i]=1; return i; } } }
    return -1;
  }
  var iArea = find(['กฟฟ.พื้นที่','พื้นที่ กฟฟ','พื้นที่','การไฟฟ้า','สังกัด']);
  var iChk  = find(['กฟฟ.ที่ตรวจสอบ','กฟฟ.ตรวจสอบ']);
  var iHub  = find(['กฟฟ.จุดรวมงาน','จุดรวมงาน','จุดร่วมงาน']);
  return { area:iArea, chk:iChk, hub:iHub };
}
function rowHub(row, c) {
  var g = function(i){ return i>=0 ? String(row[i]||'').trim() : ''; };
  var area = g(c.area), chk = g(c.chk), hub = g(c.hub);
  return canonHub(chk) || canonHub(area) || canonHub(hub) || canonHub(DEFAULT_HUB_MAP[area]) || canonHub(DEFAULT_HUB_MAP[chk]) || '';
}

// ===== PDPA: ปิดบังข้อมูลส่วนบุคคล (ผูกตามชื่อหัวคอลัมน์) =====
var PII_NAME_COLS  = ['ชื่อผู้ใช้ไฟฟ้า','ชื่อ-สกุล','ชื่อ-นามสกุล','ชื่อนามสกุล','ชื่อผู้ยื่น','ชื่อลูกค้า','ชื่อผู้ขอ','ผู้ยื่น','ผู้ติดต่อ','ผู้ประสานงาน','ผู้แทน'];
var PII_ORG_COLS   = ['ผู้ติดตั้ง','ผู้รับงาน','ผู้รับเหมา','รับงานโดย','หน่วยรับงาน','ติดตั้งโดย','บริษัท','ชื่อผู้ประกอบการ','ชื่อหน่วยงาน'];   // ชื่อบริษัท/ผู้ติดตั้ง → "บริษัท XX จำกัด"   // แสดงแบบ "นางผ*** อ***"
var PII_BLANK_COLS = ['เลขvendor','โทร','phone','อีเมล','email','ที่ตั้งโครงการ','ที่อยู่','ละติจูด','ลองจิจูด','latitude','longitude',
                      'หมายเลขผู้ใช้ไฟฟ้า','เลขที่สัญญา','เลขสัญญา','บัตรประชาชน','เลขประจำตัว','หมายเหตุca82','ผู้ดาวน์โหลดเอกสารผบส'];   // ส่งเป็นค่าว่าง (หมายเหตุอาจมีข้อมูลส่วนบุคคล · ชื่อผู้ดาวน์โหลดเอกสาร ผบส. = ชื่อพนักงาน เห็นเฉพาะผู้ login ตามสิทธิ์)
var PII_NUM_COLS   = ['เลขที่ca82','หมายเลขca82'];   // คง 2 ตัวแรก + *** (หน้าเว็บยังนับ "สร้าง CA 82 แล้ว" ได้)
var NAME_PREFIX_RE = /^(นางสาว|นาย|นาง|คุณ|น\.ส\.|ด\.ช\.|ด\.ญ\.|บริษัท|บจก\.|หจก\.|ห้างหุ้นส่วน)/;
function maskPersonName(s) {   // "นายสมชาย ใจดี" → "นาย XX XX" (คงคำนำหน้า · ไม่เหลือตัวอักษรของชื่อจริง/นามสกุล)
  s = String(s||'').trim(); if (!s) return '';
  if (/^(บริษัท|บจก\.|หจก\.|ห้างหุ้นส่วน|ร้าน)/.test(s)) return maskOrgName(s);   // ชื่อนิติบุคคล → "บริษัท XX จำกัด"
  return s.split(/\s+/).map(function(w){
    if (/^X+$/.test(w)) return w;
    var m = w.match(NAME_PREFIX_RE), p = m ? m[0] : '', rest = w.slice(p.length);
    if (!p) return 'XX';
    return rest ? p + ' XX' : p;
  }).join(' ');
}
function maskOrgName(s) {   // "บริษัท ซันไรส์ โซลาร์ จำกัด" → "บริษัท XX จำกัด" · คงค่าหมวดหมู่ PEA/Vendor/การไฟฟ้า... ไว้ (ไม่ใช่ข้อมูลส่วนบุคคล)
  s = String(s||'').trim(); if (!s || s === '-') return s;
  if (/^(pea|vendor|กฟภ\.?|กฟส\.|กฟอ\.|กฟจ\.|กฟย\.|การไฟฟ้า|xx)/i.test(s) || /^[Xx ]+$/.test(s)) return s;
  var m = s.match(/^(บริษัท|บจก\.|หจก\.|ห้างหุ้นส่วนจำกัด|ห้างหุ้นส่วน|ร้าน)/), suf = s.match(/(จำกัด\s*\(มหาชน\)|จำกัด|\(มหาชน\))\s*$/);
  return (m ? m[0] + ' ' : '') + 'XX' + (suf ? ' ' + suf[1] : '');
}
// หมายเหตุ CA 82: ผู้ไม่ได้ login เห็นเฉพาะ "แท็ก" สาเหตุจากรายการมาตรฐาน (ไม่มีข้อมูลส่วนบุคคล) — ข้อความอิสระถูกตัดทิ้ง · ต้องตรงกับ CA_ISSUES ในหน้าเว็บ
var CA_NOTE_TAGS = ['รอเอกสาร ภพ.20','ติดต่อลูกค้าไม่ได้','CA 82 เดิมผิด/ซ้ำ','รอข้อมูลจาก กฟฟ.','รอมิเตอร์/จัดสรร','อื่นๆ'];
function ca82TagOnly(s) {   // (สำรอง) เฉพาะแท็ก
  s = String(s||'').trim(); if (!s) return '';
  var m = s.match(/^\[([^\]]{1,40})\]/);
  return (m && CA_NOTE_TAGS.indexOf(m[1]) >= 0) ? '[' + m[1] + ']' : '[มีหมายเหตุ]';
}
// ผู้ไม่ login เห็นหมายเหตุเต็มแต่ผ่านการปิดบัง: ชื่อบุคคล/นิติบุคคล (ที่ขึ้นต้นด้วยคำนำหน้า) → XX · เบอร์โทร/เลขยาว/อีเมล/ลิงก์ → *** · ตัดที่ 200 ตัวอักษร
// หมายเหตุ: ชื่อที่ไม่มีคำนำหน้าตรวจจับไม่ได้ จึงให้ผู้ใช้เลี่ยงพิมพ์ชื่อลูกค้าในหมายเหตุ
function ca82NoteSafe(s) {
  s = String(s||'').trim(); if (!s) return '';
  s = s.replace(/(นางสาว|นาย|นาง|น\.ส\.|ด\.ช\.|ด\.ญ\.|คุณ)\s*[^\s\[\]\(\),;:]+(\s+[^\s\[\]\(\),;:]+)?/g, '$1 XX XX')
       .replace(/(บริษัท|บจก\.|หจก\.|ห้างหุ้นส่วนจำกัด|ห้างหุ้นส่วน|ร้าน)\s*[^\s\[\]\(\),;:]+(\s+(?!จำกัด)[^\s\[\]\(\),;:]+)?/g, '$1 XX')
       .replace(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+/g, '***')
       .replace(/https?:\/\/\S+/g, '***')
       .replace(/\d[\d\s\-]{5,}\d/g, '***');
  return s.length > 200 ? s.slice(0, 200) + '…' : s;
}
function piiKind(header) {
  var n = String(header||'').toLowerCase().replace(/\s+/g,'');
  if (!n) return '';
  if (n.indexOf('หมายเหตุca82') >= 0) return 'ca82tag';
  if (PII_ORG_COLS.some(function(k){ return n.indexOf(k) >= 0; })) return 'org';
  if (PII_NAME_COLS.some(function(k){ return n.indexOf(k) === 0; })) return 'name';
  if (PII_NUM_COLS.some(function(k){ return n.indexOf(k) >= 0; })) return 'num';
  if (n === 'ca' || n.indexOf('peano') === 0 || PII_BLANK_COLS.some(function(k){ return n.indexOf(k) >= 0; })) return 'blank';   // PEA No. แต่ไม่ใช่ TR PEA No.
  return '';
}
function maskPii(tbl, keepHub) {
  if (!tbl || !tbl.headers) return;
  var kinds = tbl.headers.map(piiKind);
  var c = (keepHub && keepHub !== 'none') ? hubCols(tbl.headers) : null;   // ผมต.: แถวในจุดร่วมงานตัวเองไม่ต้องปิดบัง
  tbl.rows.forEach(function(row){
    if (c && rowHub(row, c) === keepHub) return;
    for (var i=0;i<kinds.length;i++){
      if (kinds[i] === 'name') row[i] = maskPersonName(row[i]);
      else if (kinds[i] === 'org') row[i] = maskOrgName(row[i]);
      else if (kinds[i] === 'ca82tag') row[i] = ca82NoteSafe(row[i]);
      else if (kinds[i] === 'blank') row[i] = '';
      else if (kinds[i] === 'num') { var v = String(row[i]||'').trim(); row[i] = (v && v !== '-') ? v.slice(0,2) + '********' : v; }
    }
  });
}

function isAdmin(emp, pw) {
  var sh = sheet(EMP_TAB); if (!sh) return false;
  var data = sh.getDataRange().getValues(), h = data[0];
  var iE = colIndex(h,'รหัสพนักงาน'), iP = colIndex(h,'password'), iR = colIndex(h,'ตำแหน่ง');
  for (var r=1;r<data.length;r++){
    if (String(data[r][iE]).trim() === String(emp||'').trim() && pwMatchE(data[r][iE], data[r][iP], pw)) {
      return String(data[r][iR]||'').toLowerCase().indexOf('admin') >= 0;
    }
  }
  return false;
}

// Admin ดึง log การใช้งาน (ตรวจสิทธิ์ Admin ก่อน — ไม่บันทึก log ซ้ำ)
// Admin เปลี่ยนรหัสลับ (รหัสอนุมัติ Admin ที่ใช้สมัคร Admin ใหม่) — เฉพาะ Admin ที่ login แล้ว · เก็บในแท็บ "ตั้งค่า" B1
function doSetAdminSecret(b) {
  if (!isAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var newS = String(b.newSecret||'').trim();   // Admin ที่ login อยู่แล้ว เปลี่ยนได้เลย ไม่ต้องกรอกรหัสลับเดิม
  if (newS.length < 6) return { ok:false, error:'รหัสลับใหม่ต้องมีอย่างน้อย 6 ตัวอักษร' };
  if (newS === getAdminSecret()) return { ok:false, error:'รหัสลับใหม่ต้องไม่ซ้ำรหัสเดิม' };
  var ss = SpreadsheetApp.openById(SHEET_ID), t = ss.getSheetByName('ตั้งค่า');
  if (!t) { t = ss.insertSheet('ตั้งค่า'); t.getRange('A1').setValue('รหัสอนุมัติ Admin'); }
  t.getRange('B1').setValue(newS);
  logUser(b.emp, String(b.name||''), 'Admin', '', 'เปลี่ยนรหัสลับ (รหัสอนุมัติ Admin)');
  return { ok:true };
}
// Admin ล้างอีเมลที่ผูกไว้ (กรณีผูกผิดคน) → login ครั้งถัดไปผูกใหม่ได้
function doClearEmail(b) {
  if (!isAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var target = String(b.target||'').trim(), sh = sheet(EMP_TAB);
  var data = sh.getDataRange().getValues(), h = data[0], iE = colIndex(h,'รหัสพนักงาน'), iM = empEmailCol(h), n = 0, nm = '';
  if (!target) return { ok:false, error:'กรอกรหัสพนักงาน' };
  if (iM < 0) return { ok:false, error:'ยังไม่มีคอลัมน์อีเมล' };
  var iN = colIndex(h,'ชื่อ-สกุล');
  for (var r=1;r<data.length;r++) if (String(data[r][iE]).trim() === target && String(data[r][iM]||'').trim()) { sh.getRange(r+1, iM+1).setValue(''); n++; nm = String(data[r][iN]||''); }
  CacheService.getScriptCache().remove('tok_' + target);   // บังคับ login ใหม่
  logUser(b.emp, String(b.name||''), 'Admin', '', 'ล้างอีเมลที่ผูกของรหัส ' + target + (n ? '' : ' (ไม่พบอีเมล)'));
  return n ? { ok:true, name:nm } : { ok:false, error:'ไม่พบรหัสนี้ หรือยังไม่มีอีเมลผูกไว้' };
}
// สถิติการเข้าใช้งาน (เฉพาะ Admin): login ต่อวัน / ต่อคน จาก log ทั้งแผ่น
function doLogStats(b) {
  if (!isAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var days = Number(b.days) || 30, lg = sheet(LOG_USER_TAB);
  if (!lg) return { ok:true, perDay:[], perUser:[], total:0, uniq:0 };
  var d = lg.getDataRange().getValues(), tz = 'Asia/Bangkok';
  var cut = new Date(Date.now() - days*86400000), perDay = {}, perUser = {}, total = 0;
  for (var i=1;i<d.length;i++){
    var act = String(d[i][5]||''); if (act.indexOf('เข้าสู่ระบบ') !== 0 || act.indexOf('OTP') === 0) continue;
    var t = d[i][0] instanceof Date ? d[i][0] : new Date(d[i][0]); if (isNaN(t) || t < cut) continue;
    var day = Utilities.formatDate(t, tz, 'yyyy-MM-dd'), em = String(d[i][1]);
    perDay[day] = (perDay[day]||0) + 1; total++;
    var u = perUser[em] || (perUser[em] = { emp:em, name:String(d[i][2]), role:String(d[i][3]), hub:String(d[i][4]), n:0, last:null, days:{} });
    u.n++; u.days[day] = 1; if (!u.last || t > u.last) u.last = t;
    if (String(d[i][2])) u.name = String(d[i][2]);
  }
  var users = Object.keys(perUser).map(function(k){ var u = perUser[k]; return { emp:u.emp, name:u.name, role:u.role, hub:u.hub, n:u.n, days:Object.keys(u.days).length, last:Utilities.formatDate(u.last, tz, 'yyyy-MM-dd HH:mm') }; }).sort(function(a,b){ return b.n - a.n; });
  var dayList = Object.keys(perDay).sort().map(function(k){ return { day:k, n:perDay[k] }; });
  return { ok:true, days:days, total:total, uniq:users.length, perDay:dayList, perUser:users };
}

function doGetLog(b) {
  var sh = sheet(EMP_TAB);
  if (!sh) return { ok:false, error:'no employees' };
  var data = sh.getDataRange().getValues(), h = data[0];
  var iE = colIndex(h,'รหัสพนักงาน'), iP = colIndex(h,'password'), iR = colIndex(h,'ตำแหน่ง');
  var isAdmin = false;
  for (var r=1;r<data.length;r++){
    if (String(data[r][iE]).trim() === String(b.emp||'').trim() && pwMatchE(data[r][iE], data[r][iP], b.pw)) {
      isAdmin = String(data[r][iR]||'').toLowerCase().indexOf('admin') >= 0; break;
    }
  }
  if (!isAdmin) return { ok:false, error:'forbidden' };
  var lg = sheet(LOG_USER_TAB);
  if (!lg) return { ok:true, rows:[] };
  var d = lg.getDataRange().getValues();
  var out = d.slice(1).slice(-500).map(function(x){
    return { time:String(x[0]), emp:String(x[1]), name:String(x[2]), role:String(x[3]), hub:String(x[4]), action:String(x[5]) };
  });
  return { ok:true, rows: out.reverse() };   // ล่าสุดก่อน
}

// ผบส. ยืนยันแจ้งผล COD (ขั้น 9 → 10)
function doCod(b) {
  var reqNo = String(b.reqNo||'').trim();
  if (!reqNo) return { ok:false, error:'missing reqNo' };
  var sh = sheet(MAIN_TAB);
  if (!sh) return { ok:false, error:'ไม่พบแท็บ '+MAIN_TAB };
  var data = sh.getDataRange().getValues(), h = data[0];
  var iReq = colIndex(h,'เลขที่คำขอ'), iStatus = colIndex(h,'สถานะคำขอ');
  if (iReq < 0 || iStatus < 0) return { ok:false, error:'ไม่พบคอลัมน์ เลขที่คำขอ/สถานะคำขอ' };
  var foundRow = -1;
  for (var r=1;r<data.length;r++){ if (String(data[r][iReq]).trim() === reqNo) { foundRow = r; break; } }
  if (foundRow < 0) return { ok:false, error:'ไม่พบคำขอ '+reqNo };
  sh.getRange(foundRow+1, iStatus+1).setValue(STATUS_AFTER_COD);
  var iCod = colIndex(h, COL_COD_DATE);
  if (iCod >= 0 && b.codDate) sh.getRange(foundRow+1, iCod+1).setValue(b.codDate);
  var log = sheet(LOG_TAB);
  if (log) log.appendRow([ new Date(), reqNo, '', '', 'COD ยืนยันโดย ผบส.', '', '', String(b.codDate||''), String(b.emp||''), String(b.name||''), '' ]);
  logReqChange(b.emp, b.name, 'ผบส.', 'COD ยืนยัน (ขั้น 10)', [reqNo], 'วัน COD ' + String(b.codDate||''));
  return { ok:true };
}

// มี CA 82 แล้วหรือยัง — เงื่อนไขเดียวกับ o.caCreated ใน index.html:
// สถานะระบบ (ผซฟ.บันทึก) มีคำว่า สร้าง/แล้ว/เสร็จ · หรือหมายเลข CA 82 มีตัวเลข · หรือสถานะการสร้างบัญชี CA (PPIM) ไม่ใช่ ยัง/รอ/ไม่/กำลัง
function hasCa82(h, row) {
  for (var i=0;i<h.length;i++){
    var k = String(h[i]).toLowerCase().replace(/\s+/g,''), v = String(row[i]==null?'':row[i]).trim();
    if (!v || v==='-') continue;
    if (k.indexOf('สถานะสร้างบัญชีca82')===0) { if (/สร้าง|แล้ว|เสร็จ/.test(v)) return true; continue; }
    if (k.indexOf('หมายเลขca82')===0 || k.indexOf('เลขที่ca82')===0) { if (/\d/.test(v)) return true; continue; }
    if (k.indexOf('ca82')<0 && (k.indexOf('สถานะการสร้างบัญชี')>=0 || k.indexOf('บัญชีแสดงสัญญา')>=0)) { if (!/ยัง|รอ|ไม่|กำลัง/.test(v)) return true; }
  }
  return false;
}

// เอกสารสับเปลี่ยนต้องเป็นรูปภาพ (ผบส. ดาวน์โหลดเป็น PDF ≤ 5 MB ที่หน้าเว็บ — PDF เดิมบีบ/รวมไม่ได้)
function hasPdfPhoto(photos) {
  return (photos instanceof Array) && photos.some(function(p){ var d = (typeof p === 'string') ? p : (p && p.data); return /^data:application\/pdf/i.test(String(d||'')); });
}
function doReport(b) {
  // แนบ PDF ได้ (ผู้ใช้สั่ง 23 ธ.ค. 2569) — ผบส. ดาวน์โหลดแล้วหน้าเว็บแปลง PDF เป็นรูปรวมเป็นไฟล์เดียวให้เอง
  var reqNo = String(b.reqNo||'').trim();
  if (!reqNo) return { ok:false, error:'missing reqNo' };
  var sh = sheet(MAIN_TAB);
  if (!sh) return { ok:false, error:'ไม่พบแท็บ '+MAIN_TAB };
  var rng = sh.getDataRange(), data = rng.getValues(), h = data[0];
  var iReq = colIndex(h,'เลขที่คำขอ'), iStatus = colIndex(h,'สถานะคำขอ');
  if (iReq < 0 || iStatus < 0) return { ok:false, error:'ไม่พบคอลัมน์ เลขที่คำขอ/สถานะคำขอ' };
  var foundRow = -1;
  for (var r=1;r<data.length;r++){
    if (String(data[r][iReq]).trim() === reqNo) { foundRow = r; break; }
  }
  if (foundRow < 0) return { ok:false, error:'ไม่พบคำขอ '+reqNo };
  // ยกเลิกกฎ "ต้องมี CA 82 ก่อนรายงานสับเปลี่ยน" (ผู้ใช้สั่ง 23 ธ.ค. 2569) — รายงานได้เลยตามเงื่อนไขอื่น
  // รายงานสับเปลี่ยนได้เลย ไม่ต้องรอบันทึกผลจัดสรร (ผู้ใช้สั่ง 23 ธ.ค. 2569) — บังคับเฉพาะ CA 82 และกันรายงานซ้ำ
  // สับเปลี่ยนมิเตอร์ต้องมี "วันที่อนุมัติเชื่อมต่อ" ก่อน (ถ้าชีตมีคอลัมน์นี้) — ออกเอกสาร/จัดสรรมิเตอร์ล่วงหน้าได้ แต่รายงานสับเปลี่ยนไม่ได้
  var iAp = colIndex(h, 'วันที่อนุมัติเชื่อมต่อ');
  if (iAp >= 0 && !String(data[foundRow][iAp]||'').trim()) return { ok:false, error:'คำขอนี้ยังไม่มีวันที่อนุมัติเชื่อมต่อ — รายงานสับเปลี่ยนไม่ได้ (ต้องรอ PEA อนุมัติเชื่อมต่อก่อน)' };
  // กันรายงานซ้ำ: รายที่รายงานแล้ว (มีสถานะสับเปลี่ยน) ห้ามรายงานอีก — ถ้าผิดให้ Admin ย้อนสถานะก่อน
  var iSwapChk = colIndex(h, COL_SWAP_STATUS);
  if (iSwapChk >= 0 && String(data[foundRow][iSwapChk]||'').trim()) return { ok:false, error:'คำขอนี้รายงานสับเปลี่ยนไปแล้ว — หากรายงานผิดให้ Admin ย้อนสถานะก่อน' };

  // ⚠️ ไม่เขียนทับ "สถานะคำขอ" ของระบบ PPIM อีกต่อไป — แยกไปเก็บในคอลัมน์ของเราเอง
  // เขียน "วันที่รายงานสับเปลี่ยน" (สร้างหัวถ้ายังไม่มี) — ใช้จับเวลาขั้น รอ ผบส.
  var iSwapDate = colIndex(h, COL_SWAP_DATE);
  if (iSwapDate < 0) { iSwapDate = h.length; sh.getRange(1, iSwapDate+1).setValue(COL_SWAP_DATE); h.push(COL_SWAP_DATE); }
  sh.getRange(foundRow+1, iSwapDate+1).setValue(new Date());
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(b.codDate||''))) {   // เก็บวัน COD ที่ ผมต. เลือก (เดิมเก็บแค่ในแท็บ log)
    var iCm = colIndex(h, COL_COD_METER);
    if (iCm < 0) { iCm = h.length; sh.getRange(1, iCm+1).setValue(COL_COD_METER); h.push(COL_COD_METER); }
    sh.getRange(foundRow+1, iCm+1).setValue(String(b.codDate));
  }
  // เขียน "สถานะการสับเปลี่ยน (ระบบ)" ในคอลัมน์แยก (สร้างต่อท้ายถ้ายังไม่มี)
  var iSwapStatus = colIndex(h, COL_SWAP_STATUS);
  if (iSwapStatus < 0) { iSwapStatus = h.length; sh.getRange(1, iSwapStatus+1).setValue(COL_SWAP_STATUS); h.push(COL_SWAP_STATUS); }
  sh.getRange(foundRow+1, iSwapStatus+1).setValue(STATUS_AFTER_SWAP);

  // อัปโหลดรูป (ถ้ามี) เข้า Google Drive แล้วเก็บลิงก์
  var photoLinks = savePhotos(b.photos, reqNo);

  // บันทึก log
  var log = sheet(LOG_TAB);
  if (!log) {
    log = SpreadsheetApp.openById(SHEET_ID).insertSheet(LOG_TAB);
    log.appendRow(['เวลาบันทึก','เลขที่คำขอ','CA ลูกค้า','PEA No.','ชนิดมิเตอร์','หมายเลขมิเตอร์','เลขอ่านหน่วย','วันที่ COD','รหัสพนักงาน','ชื่อพนักงาน','รูปภาพ']);
  }
  log.appendRow([ new Date(), reqNo, String(b.ca||''), String(b.peaNo||''), String(b.phase||''),
                  String(b.meterNo||''), String(b.reading||''), String(b.codDate||''),
                  String(b.emp||''), String(b.name||''), photoLinks.join('\n') ]);
  logUser(b.emp, b.name, 'ผมต.', '', 'รายงานสับเปลี่ยนมิเตอร์ ' + reqNo);
  logReqChange(b.emp, b.name, 'ผมต.', 'รายงานสับเปลี่ยนมิเตอร์ (ขั้น 9)', [reqNo], 'มิเตอร์ ' + String(b.meterNo||'') + ' · COD ' + String(b.codDate||''));

  return { ok:true, photos:photoLinks.length };
}

// ตรวจว่าเป็น ผมต.กบล. (จุดกลาง) หรือ Admin — สำหรับดึงข้อมูลจัดสรรมิเตอร์
function isCentralOrAdmin(emp, pw) {
  var sh = sheet(EMP_TAB); if (!sh) return false;
  var data = sh.getDataRange().getValues(), h = data[0];
  var iE = colIndex(h,'รหัสพนักงาน'), iP = colIndex(h,'password'), iR = colIndex(h,'ตำแหน่ง'), iH = colIndex(h,'จุดร่วมงาน');
  for (var r=1;r<data.length;r++){
    if (String(data[r][iE]).trim() === String(emp||'').trim() && pwMatchE(data[r][iE], data[r][iP], pw)) {
      var role = String(data[r][iR]||'').toLowerCase();
      var hub = iH>=0 ? String(data[r][iH]||'') : '';
      return role.indexOf('admin') >= 0 || hub.indexOf('กบล') >= 0;
    }
  }
  return false;
}

// ตัวนับเลขที่เอกสารจัดสรร (เก็บใน A1 ของแท็บ "ลำดับเอกสารจัดสรร") — รันเลขถัดไปทุกครั้ง
function nextDocNo() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var t = ss.getSheetByName('ลำดับเอกสารจัดสรร');
  if (!t) { t = ss.insertSheet('ลำดับเอกสารจัดสรร'); t.getRange('A1').setValue(0); }
  var cur = Number(t.getRange('A1').getValue()) || 0, nx = cur + 1;
  t.getRange('A1').setValue(nx);
  return nx;
}

// ผมต.กบล. ดึงข้อมูลจัดสรร → บันทึกวันที่ดึง (รอจัดสรรมิเตอร์) + ออกเลขที่เอกสาร
function doMarkPull(b) {
  if (!isCentralOrAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var reqNos = b.reqNos || [];
  if (!reqNos.length) return { ok:false, error:'ไม่มีรายการให้ดึง' };
  var sh = sheet(MAIN_TAB); if (!sh) return { ok:false, error:'ไม่พบแท็บ '+MAIN_TAB };
  var data = sh.getDataRange().getValues(), h = data[0];
  var iReq = colIndex(h,'เลขที่คำขอ'); if (iReq < 0) return { ok:false, error:'ไม่พบคอลัมน์ เลขที่คำขอ' };
  function ensureCol(nm){ var i=colIndex(h,nm); if(i<0){ i=h.length; sh.getRange(1,i+1).setValue(nm); h.push(nm);} return i; }
  var iPull = ensureCol(COL_ALLOC_PULL);
  var rules = (b.rules && typeof b.rules === 'object') ? b.rules : null;
  var iRule = rules ? ensureCol(COL_ALLOC_RULE) : -1;
  var docNo = nextDocNo();
  var docTxt = ('00' + docNo).slice(-3) + '/' + (new Date().getFullYear() + 543);
  var iDoc = ensureCol(COL_ALLOC_DOC);
  var set = {}; reqNos.forEach(function(x){ set[String(x).trim()] = true; });
  var now = new Date(), n = 0, pulledNos = [];
  for (var r=1;r<data.length;r++){
    var rq = String(data[r][iReq]).trim();
    if (set[rq] && !String(data[r][iPull]||'').trim()) { sh.getRange(r+1, iPull+1).setValue(now); sh.getRange(r+1, iDoc+1).setValue(docTxt); n++; pulledNos.push(rq); }
    if (set[rq] && iRule >= 0 && rules[rq] != null) sh.getRange(r+1, iRule+1).setValue(String(rules[rq]).slice(0,120));
  }
  saveAllocDoc(docNo, b.emp, b.name, n, reqNos);
  logReqChange(b.emp, b.name, 'ผมต.กบล', 'ออกเอกสารจัดสรร (รอจัดสรรมิเตอร์)', pulledNos, 'เลขที่ ' + docTxt);
  logUser(b.emp, b.name, 'ผมต.กบล', '', 'ออกเอกสารจัดสรรเลขที่ ' + docNo + ' · ดึง ' + n + ' ราย');
  return { ok:true, marked:n, docNo:docNo };
}

// เติมเลขที่ขอจัดสรรย้อนหลัง (กดรันเองครั้งเดียวใน Apps Script editor) — เติมเฉพาะช่องที่ว่าง ไม่เขียนทับ · ข้ามเอกสารที่ยกเลิก
function backfillAllocDocNo(){
  var t = allocDocSheet().getDataRange().getValues();
  var sh = sheet(MAIN_TAB); var data = sh.getDataRange().getValues(), h = data[0];
  var iReq = colIndex(h,'เลขที่คำขอ'); if (iReq < 0) { Logger.log('ไม่พบคอลัมน์ เลขที่คำขอ'); return; }
  var iDoc = colIndex(h,COL_ALLOC_DOC); if (iDoc < 0) { iDoc = h.length; sh.getRange(1,iDoc+1).setValue(COL_ALLOC_DOC); }
  var map = {};   // reqNo -> เลขที่เอกสาร (เอกสารหลังสุดที่ไม่ยกเลิกชนะ)
  for (var i=1;i<t.length;i++){
    if (String(t[i][6]||'') === 'ยกเลิก') continue;
    var d = t[i][1], yr = (d instanceof Date ? d.getFullYear() : new Date().getFullYear()) + 543;
    var txt = ('00' + String(t[i][0])).slice(-3) + '/' + yr;
    String(t[i][5]||'').split(',').forEach(function(x){ x = String(x).trim(); if (x) map[x] = txt; });
  }
  var n = 0;
  for (var r=1;r<data.length;r++){
    var rq = String(data[r][iReq]).trim();
    if (map[rq] && !String(data[r][iDoc]||'').trim()) { sh.getRange(r+1, iDoc+1).setValue(map[rq]); n++; }
  }
  Logger.log('เติมเลขที่ขอจัดสรรย้อนหลัง ' + n + ' ราย');
}

// ===== ประวัติเอกสารจัดสรรที่ออกจากระบบแล้ว =====
var DOC_TAB = 'บันทึกการจัดสรร';
function allocDocSheet(){
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var t = ss.getSheetByName(DOC_TAB);
  if (!t) { t = ss.insertSheet(DOC_TAB);
    t.appendRow(['เลขที่','วันที่ออก','รหัสผู้ออก','ชื่อผู้ออก','จำนวนราย','เลขที่คำขอ','สถานะ','แก้ไขล่าสุด','ผู้แก้ไข','เหตุผลแก้ไข']); }
  return t;
}
function saveAllocDoc(docNo, emp, name, n, reqNos){
  try{ allocDocSheet().appendRow([docNo, new Date(), String(emp||''), String(name||''), n, (reqNos||[]).join(','), 'ออกแล้ว', '', '', '']); }catch(e){}
}
// ===== เอกสารขอจัดสรรฉบับจริง (PDF ที่ลงนาม/อนุมัติแล้ว) แนบกับเลขที่เอกสาร =====
// เก็บไฟล์ใน Drive โฟลเดอร์ย่อย ALLOC_PDF_FOLDER ใต้ PHOTO_FOLDER_ID · File ID อยู่คอลัมน์ K (index 10) ของแท็บบันทึกการจัดสรร
// แนบ = ผมต.กบล./Admin · เปิดดู = พนักงานที่ login (ไม่เปิดสาธารณะ) · แนบซ้ำ = ไฟล์เดิมย้ายไปถังขยะ
var ALLOC_PDF_FOLDER = 'เอกสารขอจัดสรร (ฉบับจริง)';
function allocDocRow_(docNo){ var t = allocDocSheet(), d = t.getDataRange().getValues();
  for (var r=1;r<d.length;r++) if (String(d[r][0]).trim() === String(docNo).trim()) return { t:t, r:r+1, row:d[r] };
  return null; }
function doUploadAllocPdf(b){
  if (!isCentralOrAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var x = allocDocRow_(b.docNo); if (!x) return { ok:false, error:'ไม่พบเอกสารเลขที่ ' + b.docNo };
  var m = String(b.data||'').match(/^data:application\/pdf;base64,(.+)$/); if (!m) return { ok:false, error:'ต้องเป็นไฟล์ PDF' };
  var bytes = Utilities.base64Decode(m[1]); if (bytes.length > 15*1024*1024) return { ok:false, error:'ไฟล์ใหญ่เกิน 15 MB' };
  var parent = DriveApp.getFolderById(PHOTO_FOLDER_ID), it = parent.getFoldersByName(ALLOC_PDF_FOLDER);
  var folder = it.hasNext() ? it.next() : parent.createFolder(ALLOC_PDF_FOLDER);
  var no = String(b.docNo).trim(), ts = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMdd_HHmm');
  var f = folder.createFile(Utilities.newBlob(bytes, 'application/pdf', 'ขอจัดสรรมิเตอร์_กวว.(น1)' + ('00'+no).slice(-3) + '_' + ts + '.pdf'));
  f.setDescription('เอกสารขอจัดสรรฉบับจริง เลขที่ ' + no + ' · แนบโดย ' + String(b.name||b.emp||'') + ' · ไฟล์ต้นฉบับ: ' + String(b.fileName||''));
  var hd = x.t.getRange(1, 11); if (!String(hd.getValue()||'').trim()) hd.setValue('ไฟล์ฉบับจริง (Drive)');
  var oldId = String(x.row[10]||'').trim();
  x.t.getRange(x.r, 11).setValue(f.getId());
  if (oldId) { try { DriveApp.getFileById(oldId).setTrashed(true); } catch (e) {} }
  logUser(b.emp, b.name, 'ผมต.กบล', '', 'แนบเอกสารขอจัดสรรฉบับจริง เลขที่ ' + no + (oldId ? ' (แทนฉบับเดิม)' : ''));
  return { ok:true, replaced: !!oldId };
}
function doGetAllocPdf(b){
  if (!getAuthUser(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var x = allocDocRow_(b.docNo); if (!x) return { ok:false, error:'ไม่พบเอกสารเลขที่ ' + b.docNo };
  var id = String(x.row[10]||'').trim(); if (!id) return { ok:false, error:'ยังไม่ได้แนบฉบับจริง' };
  var f = DriveApp.getFileById(id);
  return { ok:true, name:f.getName(), data:'data:application/pdf;base64,' + Utilities.base64Encode(f.getBlob().getBytes()) };
}
function doGetAllocDocs(b){
  if (!getAuthUser(b.emp, b.pw)) return { ok:false, error:'forbidden' };   // PDPA: มีชื่อพนักงาน + เลขคำขอ → ต้อง login
  var t = allocDocSheet(); var d = t.getDataRange().getValues();
  var tz = Session.getScriptTimeZone(); var out = [];
  for (var r=1;r<d.length;r++){
    out.push({ docNo:d[r][0], date:(d[r][1] instanceof Date)?Utilities.formatDate(d[r][1],tz,'yyyy-MM-dd HH:mm:ss'):String(d[r][1]||''),
      emp:String(d[r][2]||''), name:String(d[r][3]||''), count:Number(d[r][4])||0,
      reqNos:String(d[r][5]||'').split(',').filter(function(x){return x;}),
      status:String(d[r][6]||'ออกแล้ว'),
      editedAt:(d[r][7] instanceof Date)?Utilities.formatDate(d[r][7],tz,'yyyy-MM-dd HH:mm:ss'):String(d[r][7]||''),
      editedBy:String(d[r][8]||''), reason:String(d[r][9]||''), hasPdf: !!String(d[r][10]||'').trim() });
  }
  out.reverse();   // ล่าสุดก่อน
  return { ok:true, docs:out };
}
function doEditAllocDoc(b){
  if (!isCentralOrAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  if (!String(b.reason||'').trim()) return { ok:false, error:'ต้องระบุเหตุผลการแก้ไข' };
  var t = allocDocSheet(); var d = t.getDataRange().getValues();
  for (var r=1;r<d.length;r++){
    if (String(d[r][0]) === String(b.docNo)) {
      t.getRange(r+1,7).setValue('แก้ไข');
      t.getRange(r+1,8).setValue(new Date());
      t.getRange(r+1,9).setValue(String(b.name||b.emp||''));
      t.getRange(r+1,10).setValue(String(b.reason||''));
      break;
    }
  }
  logUser(b.emp, b.name, 'ผมต.กบล', '', 'ขอแก้ไขเอกสารจัดสรรเลขที่ ' + b.docNo + ' · เหตุผล: ' + String(b.reason||''));
  return { ok:true };
}

// ยกเลิกเอกสารขอจัดสรร: คืนรายการที่ยังไม่จัดสรรกลับเป็น "ยังไม่ดึง" (ล้างวันที่ดึง) + ตั้งสถานะเอกสาร = ยกเลิก
function doCancelAllocDoc(b){
  if (!isCentralOrAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  if (!String(b.reason||'').trim()) return { ok:false, error:'ต้องระบุเหตุผลการยกเลิก' };
  var t = allocDocSheet(); var d = t.getDataRange().getValues(); var reqNos = null, rowIdx = -1;
  for (var r=1;r<d.length;r++){ if (String(d[r][0]) === String(b.docNo)) { reqNos = String(d[r][5]||'').split(',').filter(function(x){return x;}); rowIdx = r; break; } }
  if (rowIdx < 0) return { ok:false, error:'ไม่พบเอกสารเลขที่ ' + b.docNo };
  if (String(d[rowIdx][6]||'') === 'ยกเลิก') return { ok:false, error:'เอกสารนี้ถูกยกเลิกไปแล้ว' };
  var sh = sheet(MAIN_TAB); var data = sh.getDataRange().getValues(), h = data[0];
  var iReq = colIndex(h,'เลขที่คำขอ'), iPull = colIndex(h,COL_ALLOC_PULL), iAlloc = colIndex(h,COL_ALLOC_DATE), iDocC = colIndex(h,COL_ALLOC_DOC);
  var set = {}; reqNos.forEach(function(x){ set[String(x).trim()] = true; });
  var n = 0, skipped = 0, revNos = [], skipNos = [];
  if (iReq >= 0 && iPull >= 0) {
    for (var r2=1;r2<data.length;r2++){
      var rq = String(data[r2][iReq]).trim(); if (!set[rq]) continue;
      if (iAlloc >= 0 && String(data[r2][iAlloc]||'').trim()) { skipped++; skipNos.push(rq); continue; }   // จัดสรรแล้ว → ไม่คืน
      if (String(data[r2][iPull]||'').trim()) { sh.getRange(r2+1, iPull+1).clearContent(); if (iDocC >= 0) sh.getRange(r2+1, iDocC+1).clearContent(); n++; revNos.push(rq); }
    }
  }
  logReqChange(b.emp, b.name, 'ผมต.กบล', 'ยกเลิกเอกสารจัดสรร (กลับเป็นยังไม่ออกเอกสาร)', revNos, 'เอกสารเลขที่ ' + b.docNo + ' · เหตุผล: ' + String(b.reason||''));
  logReqChange(b.emp, b.name, 'ผมต.กบล', 'ยกเลิกเอกสาร แต่ไม่คืนรายนี้ (จัดสรรแล้ว)', skipNos, 'เอกสารเลขที่ ' + b.docNo);
  t.getRange(rowIdx+1,7).setValue('ยกเลิก');
  t.getRange(rowIdx+1,8).setValue(new Date());
  t.getRange(rowIdx+1,9).setValue(String(b.name||b.emp||''));
  t.getRange(rowIdx+1,10).setValue('ยกเลิก: ' + String(b.reason||''));
  logUser(b.emp, b.name, 'ผมต.กบล', '', 'ยกเลิกเอกสารจัดสรรเลขที่ ' + b.docNo + ' · คืน ' + n + ' ราย (ข้าม ' + skipped + ' ที่จัดสรรแล้ว) · เหตุผล: ' + String(b.reason||''));
  return { ok:true, reverted:n, skipped:skipped };
}

// กู้เอกสารขอจัดสรรที่ยกเลิก (28 ธ.ค. 2569): สถานะกลับเป็น "ออกแล้ว" + เขียนวันที่ดึง (วันที่กู้) และเลขที่เอกสารกลับให้รายที่ยังไม่จัดสรร
// ข้ามรายที่จัดสรรแล้ว (ไม่ได้ถูกล้างตอนยกเลิก) และรายที่ถูกดึงเข้าเอกสารอื่นไปแล้ว (วันที่ดึงไม่ว่าง) — ไม่เขียนทับ
function doRestoreAllocDoc(b){
  if (!isCentralOrAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var t = allocDocSheet(); var d = t.getDataRange().getValues(), rowIdx = -1, reqNos = [];
  for (var r=1;r<d.length;r++){ if (String(d[r][0]) === String(b.docNo)) { reqNos = String(d[r][5]||'').split(',').filter(function(x){return x;}); rowIdx = r; break; } }
  if (rowIdx < 0) return { ok:false, error:'ไม่พบเอกสารเลขที่ ' + b.docNo };
  if (String(d[rowIdx][6]||'') !== 'ยกเลิก') return { ok:false, error:'เอกสารนี้ไม่ได้อยู่ในสถานะยกเลิก' };
  var sh = sheet(MAIN_TAB); var data = sh.getDataRange().getValues(), h = data[0];
  var iReq = colIndex(h,'เลขที่คำขอ'), iPull = colIndex(h,COL_ALLOC_PULL), iAlloc = colIndex(h,COL_ALLOC_DATE), iDocC = colIndex(h,COL_ALLOC_DOC);
  if (iReq < 0 || iPull < 0 || iDocC < 0) return { ok:false, error:'ไม่พบคอลัมน์วันที่ดึง/เลขที่เอกสารในชีต' };
  var yr = (d[rowIdx][1] instanceof Date) ? d[rowIdx][1].getFullYear() + 543 : new Date().getFullYear() + 543;
  var docTxt = ('00' + b.docNo).slice(-3) + '/' + yr, now = new Date();
  var set = {}; reqNos.forEach(function(x){ set[String(x).trim()] = true; });
  var n = 0, skipped = 0, resNos = [], skipNos = [];
  for (var r2=1;r2<data.length;r2++){
    var rq = String(data[r2][iReq]).trim(); if (!set[rq]) continue;
    var hasAlloc = iAlloc >= 0 && String(data[r2][iAlloc]||'').trim(), hasPull = String(data[r2][iPull]||'').trim();
    if (hasAlloc || hasPull) { skipped++; skipNos.push(rq); continue; }
    sh.getRange(r2+1, iPull+1).setValue(now); sh.getRange(r2+1, iDocC+1).setValue(docTxt); n++; resNos.push(rq);
  }
  t.getRange(rowIdx+1,7).setValue('ออกแล้ว');
  t.getRange(rowIdx+1,8).setValue(now);
  t.getRange(rowIdx+1,9).setValue(String(b.name||b.emp||''));
  t.getRange(rowIdx+1,10).setValue('กู้คืนหลังยกเลิก');
  logReqChange(b.emp, b.name, 'ผมต.กบล', 'กู้เอกสารจัดสรรที่ยกเลิก (กลับเป็นรอจัดสรร)', resNos, 'เอกสารเลขที่ ' + b.docNo);
  logUser(b.emp, b.name, 'ผมต.กบล', '', 'กู้เอกสารจัดสรรเลขที่ ' + b.docNo + ' · ดึงกลับ ' + n + ' ราย (ข้าม ' + skipped + ' ที่จัดสรรแล้ว/อยู่เอกสารอื่น)');
  return { ok:true, restored:n, skipped:skipped };
}

// ===== รายงานผลการจัดสรรมิเตอร์ (จัดสรรเสร็จแล้ว) =====
var DONE_TAB = 'บันทึกผลการจัดสรร';
function allocDoneSheet(){
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var t = ss.getSheetByName(DONE_TAB);
  if (!t) { t = ss.insertSheet(DONE_TAB);
    t.appendRow(['เลขที่บันทึกผล','อ้างอิงเลขที่ขอจัดสรร','วันที่รายงาน','รหัสผู้รายงาน','ชื่อผู้รายงาน','จำนวน','เลขที่คำขอ','หมายเหตุ']); }
  return t;
}
// ผมต.กบล. รายงานว่าจัดสรรมิเตอร์เสร็จแล้ว → ลงวันที่จัดสรรมิเตอร์ + บันทึกเลขที่ผล (กรอกเอง) อ้างอิงเลขที่ขอจัดสรร
function doAllocDone(b){
  if (!isCentralOrAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var reqNos = b.reqNos || [];
  if (!reqNos.length) return { ok:false, error:'ไม่มีรายการที่เลือก' };
  if (!String(b.resultNo||'').trim()) return { ok:false, error:'กรุณากรอกเลขที่บันทึกผลการจัดสรร' };
  var sh = sheet(MAIN_TAB); if (!sh) return { ok:false, error:'ไม่พบแท็บ '+MAIN_TAB };
  var data = sh.getDataRange().getValues(), h = data[0];
  var iReq = colIndex(h,'เลขที่คำขอ'); if (iReq < 0) return { ok:false, error:'ไม่พบคอลัมน์ เลขที่คำขอ' };
  function ensureCol(nm){ var i=colIndex(h,nm); if(i<0){ i=h.length; sh.getRange(1,i+1).setValue(nm); h.push(nm);} return i; }
  var iAlloc = ensureCol(COL_ALLOC_DATE);
  var set = {}; reqNos.forEach(function(x){ set[String(x).trim()] = true; });
  var now = new Date(), n = 0, doneNos = [], restoredNos = [];
  var iHoldS = colIndex(h,COL_SWAP_STATUS_HOLD), iHoldD = colIndex(h,COL_SWAP_DATE_HOLD), iSwapS = colIndex(h,COL_SWAP_STATUS), iSwapD = colIndex(h,COL_SWAP_DATE);
  for (var r=1;r<data.length;r++){
    var rq = String(data[r][iReq]).trim();
    if (set[rq] && !String(data[r][iAlloc]||'').trim()) {
      sh.getRange(r+1, iAlloc+1).setValue(now); n++; doneNos.push(rq);
      // คืนสถานะสับเปลี่ยนที่ Admin พักไว้ → กลับเป็นสถานะตามชีตเดิม (เช่น รอ ผบส. กด COD)
      if (iHoldS >= 0 && String(data[r][iHoldS]||'').trim()) {
        if (iSwapS < 0) { iSwapS = ensureCol(COL_SWAP_STATUS); }
        if (iSwapD < 0) { iSwapD = ensureCol(COL_SWAP_DATE); }
        sh.getRange(r+1, iSwapS+1).setValue(data[r][iHoldS]); sh.getRange(r+1, iHoldS+1).setValue('');
        if (iHoldD >= 0) { sh.getRange(r+1, iSwapD+1).setValue(data[r][iHoldD]); sh.getRange(r+1, iHoldD+1).setValue(''); }
        restoredNos.push(rq);
      }
    }
  }
  if (restoredNos.length) logReqChange(b.emp, b.name, 'ผมต.กบล', 'คืนสถานะสับเปลี่ยนที่พักไว้ (หลังบันทึกผลจัดสรร)', restoredNos, 'กลับเป็นสถานะตามชีต');
  logReqChange(b.emp, b.name, 'ผมต.กบล', 'บันทึกผลจัดสรร (จัดสรรแล้ว → รอสับเปลี่ยน)', doneNos, 'เลขที่บันทึกผล ' + String(b.resultNo) + (b.refNo ? ' · อ้างอิง ' + String(b.refNo) : ''));
  allocDoneSheet().appendRow([String(b.resultNo), String(b.refNo||''), now, String(b.emp||''), String(b.name||''), n, reqNos.join(','), String(b.note||'')]);
  logUser(b.emp, b.name, 'ผมต.กบล', '', 'รายงานผลจัดสรรเลขที่ ' + b.resultNo + ' (อ้างอิง ' + String(b.refNo||'-') + ') · จัดสรร ' + n + ' ราย');
  return { ok:true, done:n };
}
function doGetAllocDoneDocs(b){
  if (!getAuthUser(b.emp, b.pw)) return { ok:false, error:'forbidden' };   // PDPA: ต้อง login
  var t = allocDoneSheet(); var d = t.getDataRange().getValues(); var tz = Session.getScriptTimeZone(); var out=[];
  for (var r=1;r<d.length;r++){
    out.push({ resultNo:String(d[r][0]||''), refNo:String(d[r][1]||''),
      date:(d[r][2] instanceof Date)?Utilities.formatDate(d[r][2],tz,'yyyy-MM-dd HH:mm:ss'):String(d[r][2]||''),
      emp:String(d[r][3]||''), name:String(d[r][4]||''), count:Number(d[r][5])||0,
      reqNos:String(d[r][6]||'').split(',').filter(function(x){return x;}), note:String(d[r][7]||'') });
  }
  out.reverse(); return { ok:true, docs:out };
}

// ตรวจว่าเป็น ผซฟ. หรือ Admin (สำหรับบันทึก CA 82)
function isCaOrAdmin(emp, pw) {
  var sh = sheet(EMP_TAB); if (!sh) return false;
  var data = sh.getDataRange().getValues(), h = data[0];
  var iE = colIndex(h,'รหัสพนักงาน'), iP = colIndex(h,'password'), iR = colIndex(h,'ตำแหน่ง');
  for (var r=1;r<data.length;r++){
    if (String(data[r][iE]).trim() === String(emp||'').trim() && pwMatchE(data[r][iE], data[r][iP], pw)) {
      var role = String(data[r][iR]||'').toLowerCase();
      return role.indexOf('admin') >= 0 || String(data[r][iR]||'').indexOf('ผซฟ') >= 0;
    }
  }
  return false;
}

// ใครแก้ไข CA 82 ของแถวนี้ได้: ผซฟ./Admin = ทุกจุด · ผบส. = เฉพาะคำขอในจุดร่วมงานของตน (ไม่รวมจุดกลาง) · คืนป้ายตำแหน่งสำหรับ log หรือ '' ถ้าไม่มีสิทธิ์
function ca82Actor(b, h, row) {
  if (isCaOrAdmin(b.emp, b.pw)) return 'ผซฟ.';
  var u = getAuthUser(b.emp, b.pw);
  if (u && (isPbsKind(u.role) || String(u.role||'').indexOf('ผบค') >= 0)) {
    var hub = canonHub(u.hub) || '';
    if (hub && hub !== CENTRAL_HUB && rowHub(row, hubCols(h)) === hub) return isPbsKind(u.role) ? 'ผบส.' : 'ผบค.';
  }
  return '';
}
// ===== เลข Vendor + VAT 7% (24 ธ.ค. 2569): Admin และ ผซฟ. ทุกคำขอ · ผบร./ผบง. เฉพาะคำขอในจุดร่วมงานของตน =====
var COL_VENDOR_NO = 'เลข Vendor (ระบบ)', COL_VENDOR_VAT = 'มี VAT 7% (ระบบ)', COL_VENDOR_BY = 'ผู้บันทึก Vendor/VAT (ระบบ)', COL_VENDOR_DATE = 'วันที่บันทึก Vendor/VAT (ระบบ)';
function vendorActor(b, h, row) {
  if (isAdmin(b.emp, b.pw)) return 'Admin';
  var u = getAuthUser(b.emp, b.pw), rl = u ? String(u.role||'') : '';
  if (u && /ผซฟ/.test(rl)) return 'ผซฟ.';   // ผซฟ. แก้ Vendor/VAT ได้ทุกจุดร่วมงาน (เพิ่ม 25 ธ.ค. 2569 ตามที่ผู้ดูแลระบบอนุมัติ)
  if (u && /ผบร|ผบง/.test(rl)) {
    var hub = canonHub(u.hub) || '';
    if (hub && hub !== CENTRAL_HUB && rowHub(row, hubCols(h)) === hub) return /ผบง/.test(rl) ? 'ผบง.' : 'ผบร.';
  }
  return '';
}
function doSetVendor(b) {
  if (!String(b.emp||'').trim()) return { ok:false, error:'forbidden' };
  var reqNo = String(b.reqNo||'').trim(), vno = String(b.vendorNo||'').trim(), vat = (b.vat === true || b.vat === 'true');
  if (!reqNo) return { ok:false, error:'missing reqNo' };
  if (!/^[A-Za-z0-9\-]{0,20}$/.test(vno)) return { ok:false, error:'เลข Vendor ใช้ได้เฉพาะตัวอักษรอังกฤษ ตัวเลข และ - (ไม่เกิน 20 ตัว)' };
  var sh = sheet(MAIN_TAB); if (!sh) return { ok:false, error:'ไม่พบแท็บ '+MAIN_TAB };
  var data = sh.getDataRange().getValues(), h = data[0], iReq = colIndex(h,'เลขที่คำขอ');
  if (iReq < 0) return { ok:false, error:'ไม่พบคอลัมน์ เลขที่คำขอ' };
  var fr = -1; for (var r=1;r<data.length;r++){ if (String(data[r][iReq]).trim() === reqNo) { fr = r; break; } }
  if (fr < 0) return { ok:false, error:'ไม่พบคำขอ '+reqNo };
  var actor = vendorActor(b, h, data[fr]); if (!actor) return { ok:false, error:'forbidden' };
  function ensureCol(nm){ var i=colIndex(h,nm); if(i<0){ i=h.length; sh.getRange(1,i+1).setValue(nm); h.push(nm);} return i; }
  var iN = ensureCol(COL_VENDOR_NO), iV = ensureCol(COL_VENDOR_VAT), iB = ensureCol(COL_VENDOR_BY), iD = ensureCol(COL_VENDOR_DATE);
  var prevNo = String(data[fr][iN]||'').trim(), prevVat = String(data[fr][iV]||'').trim();
  sh.getRange(fr+1, iN+1).setValue(vno); sh.getRange(fr+1, iV+1).setValue(vat ? 'มี' : 'ไม่มี');
  sh.getRange(fr+1, iB+1).setValue(String(b.name||b.emp)); sh.getRange(fr+1, iD+1).setValue(new Date());
  var detail = 'Vendor ' + (prevNo||'-') + ' → ' + (vno||'-') + ' · VAT 7% ' + (prevVat||'-') + ' → ' + (vat?'มี':'ไม่มี');
  logUser(b.emp, b.name, actor, '', 'บันทึก Vendor/VAT ' + reqNo + ': ' + detail);
  logReqChange(b.emp, b.name, actor, 'บันทึก Vendor/VAT', [reqNo], detail);
  return { ok:true };
}
// ผซฟ./Admin/ผบส.(เฉพาะจุดตน) บันทึกว่าสร้างบัญชี CA 82 แล้ว / แก้ไข — เขียนลงคอลัมน์ระบบ (ไม่ทับ PPIM)
function doCreateCA82(b) {
  if (!String(b.emp||'').trim()) return { ok:false, error:'forbidden' };
  var reqNo = String(b.reqNo||'').trim();
  if (!reqNo) return { ok:false, error:'missing reqNo' };
  var caNo = String(b.caNo||'').trim();
  var reason = String(b.reason||'').trim();   // เหตุผล (กรณีแก้ไข)
  var sh = sheet(MAIN_TAB);
  if (!sh) return { ok:false, error:'ไม่พบแท็บ '+MAIN_TAB };
  var data = sh.getDataRange().getValues(), h = data[0];
  var iReq = colIndex(h,'เลขที่คำขอ');
  if (iReq < 0) return { ok:false, error:'ไม่พบคอลัมน์ เลขที่คำขอ' };
  var foundRow = -1;
  for (var r=1;r<data.length;r++){ if (String(data[r][iReq]).trim() === reqNo) { foundRow = r; break; } }
  if (foundRow < 0) return { ok:false, error:'ไม่พบคำขอ '+reqNo };
  var actor = ca82Actor(b, h, data[foundRow]);
  if (!actor) return { ok:false, error:'forbidden' };
  function ensureCol(nm){ var i=colIndex(h,nm); if(i<0){ i=h.length; sh.getRange(1,i+1).setValue(nm); h.push(nm);} return i; }
  var iSt = ensureCol(COL_CA82_STATUS), iNo = ensureCol(COL_CA82_NO), iDt = ensureCol(COL_CA82_DATE);
  var prevNo = String(data[foundRow][iNo]||'').trim();
  var isEdit = !!prevNo;   // มีค่าเดิม = เป็นการแก้ไข
  if (isEdit && !reason) return { ok:false, error:'ต้องระบุเหตุผลในการแก้ไข' };
  sh.getRange(foundRow+1, iSt+1).setValue('สร้างบัญชี CA 82 แล้ว');
  sh.getRange(foundRow+1, iNo+1).setValue(caNo);
  sh.getRange(foundRow+1, iDt+1).setValue(new Date());
  var act = isEdit
    ? ('แก้ไข CA 82 ' + reqNo + ' จาก ' + prevNo + ' → ' + caNo + ' | เหตุผล: ' + reason)
    : ('สร้างบัญชี CA 82 ' + reqNo + (caNo?(' ('+caNo+')'):''));
  logUser(b.emp, b.name, actor, '', act);
  logReqChange(b.emp, b.name, actor, isEdit ? 'แก้ไข CA 82' : 'สร้างบัญชี CA 82', [reqNo], (prevNo ? prevNo + ' → ' : '') + caNo + (reason ? ' | เหตุผล: ' + reason : ''));
  return { ok:true, isEdit:isEdit };
}

// ผซฟ./Admin บันทึกหมายเหตุ CA 82 ของคำขอ (แทนที่ค่าเดิม · ว่าง = ลบหมายเหตุ) — เขียนคอลัมน์ระบบ + log
function doCa82Note(b) {
  if (!String(b.emp||'').trim()) return { ok:false, error:'forbidden' };
  var reqNo = String(b.reqNo||'').trim(), note = String(b.note||'').trim().slice(0, 500);
  if (!reqNo) return { ok:false, error:'missing reqNo' };
  var sh = sheet(MAIN_TAB);
  if (!sh) return { ok:false, error:'ไม่พบแท็บ '+MAIN_TAB };
  var data = sh.getDataRange().getValues(), h = data[0];
  var iReq = colIndex(h,'เลขที่คำขอ');
  if (iReq < 0) return { ok:false, error:'ไม่พบคอลัมน์ เลขที่คำขอ' };
  var foundRow = -1;
  for (var r=1;r<data.length;r++){ if (String(data[r][iReq]).trim() === reqNo) { foundRow = r; break; } }
  if (foundRow < 0) return { ok:false, error:'ไม่พบคำขอ '+reqNo };
  var actor = ca82Actor(b, h, data[foundRow]);
  if (!actor) return { ok:false, error:'forbidden' };
  var iNote = colIndex(h, COL_CA82_NOTE);
  if (iNote < 0) { iNote = h.length; sh.getRange(1, iNote+1).setValue(COL_CA82_NOTE); }
  sh.getRange(foundRow+1, iNote+1).setValue(note);
  logUser(b.emp, b.name, actor, '', (note ? 'หมายเหตุ CA 82 ' + reqNo + ': ' + note : 'ลบหมายเหตุ CA 82 ' + reqNo));
  return { ok:true };
}

// ===== ผบส. ดาวน์โหลดเอกสารสับเปลี่ยน (รูปจาก ผมต. → หน้าเว็บรวมเป็น PDF ≤ 5 MB) =====
// ขั้นตอน: pbsotp (ยืนยันรหัสพนักงาน → ส่ง OTP 6 หลักทางอีเมลในทะเบียน · หมดอายุ 5 นาที · ขอได้ ≤5 ครั้ง/10 นาที)
//          pbsfiles (ใส่ OTP ถูก 1 ครั้ง = ดาวน์โหลดได้ 1 ครั้ง · ผิดได้ ≤5 ครั้ง) → คืนรูปข้อ 1–3 + บันทึกการดาวน์โหลดลงชีต/log
var PBS_OTP_TTL = 300, PBS_OTP_MAXTRY = 5, PBS_OTP_MAXREQ = 5;
function isPbsKind(role) { return String(role||'').indexOf('ผบส') >= 0; }
// ผบส. เห็น/ดาวน์โหลดเฉพาะงานในจุดร่วมงานของตน · Admin และจุดกลาง กบล.กฟน.1 เห็นทุกจุด
function pbsScopeOk(u, rr) {
  if (String(u.role||'').toLowerCase().indexOf('admin') >= 0) return true;
  var myHub = canonHub(u.hub) || '';
  if (!myHub) return false;
  if (myHub === CENTRAL_HUB) return true;
  return rowHub(rr.data[rr.row], hubCols(rr.h)) === myHub;
}
function pbsAllowed(u) { return !!u && (isPbsKind(u.role) || String(u.role||'').toLowerCase().indexOf('admin') >= 0); }
function empEmail(emp) {
  var sh = sheet(EMP_TAB); if (!sh) return '';
  var data = sh.getDataRange().getValues(), h = data[0], iE = colIndex(h,'รหัสพนักงาน'), iM = -1;
  for (var c=0;c<h.length;c++) if (/อีเมล|email/i.test(String(h[c]))) { iM = c; break; }
  if (iM < 0) return '';
  for (var r=1;r<data.length;r++) if (String(data[r][iE]).trim() === String(emp).trim()) { var v = String(data[r][iM]||'').trim(); if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return v; }
  return '';
}
function maskEmail(e) { var m = String(e).match(/^(.)(.*)(@.+)$/); return m ? m[1] + '***' + m[3] : '***'; }
function otpHash(code, emp, reqNo) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'pbs|' + code + '|' + emp + '|' + reqNo + '|' + SHEET_ID));
}
function pbsReportedRow(reqNo) {
  var sh = sheet(MAIN_TAB); if (!sh) return { error:'ไม่พบแท็บ '+MAIN_TAB };
  var data = sh.getDataRange().getValues(), h = data[0], iReq = colIndex(h,'เลขที่คำขอ'), iSw = colIndex(h, COL_SWAP_STATUS);
  if (iReq < 0) return { error:'ไม่พบคอลัมน์ เลขที่คำขอ' };
  for (var r=1;r<data.length;r++) if (String(data[r][iReq]).trim() === reqNo) {
    if (iSw < 0 || !String(data[r][iSw]||'').trim()) return { error:'คำขอนี้ยังไม่ได้รายงานผลสับเปลี่ยน' };
    return { sh:sh, data:data, h:h, row:r };
  }
  return { error:'ไม่พบคำขอ '+reqNo };
}
function doPbsOtp(b) {
  var u = getAuthUser(b.emp, b.pw); if (!pbsAllowed(u)) return { ok:false, error:'forbidden' };
  var emp = String(b.emp||'').trim(), reqNo = String(b.reqNo||'').trim();
  if (String(b.empConfirm||'').trim() !== emp) return { ok:false, error:'รหัสพนักงานที่กรอกไม่ตรงกับบัญชีที่ login' };
  if (!reqNo) return { ok:false, error:'missing reqNo' };
  var rr = pbsReportedRow(reqNo); if (rr.error) return { ok:false, error:rr.error };
  if (!pbsScopeOk(u, rr)) return { ok:false, error:'คำขอนี้ไม่อยู่ในจุดร่วมงานของท่าน หรือบัญชียังไม่ระบุจุดร่วมงาน — ติดต่อ Admin' };
  var to = empEmail(emp);
  if (!to) return { ok:false, error:'ไม่มีอีเมลของท่านในทะเบียนพนักงาน — แจ้ง Admin เพิ่มอีเมลในแท็บ พนักงานมิเตอร์ (คอลัมน์ อีเมล)' };
  var cache = CacheService.getScriptCache(), ck = 'pbsotpn_' + emp, n = Number(cache.get(ck) || 0);
  if (n >= PBS_OTP_MAXREQ) return { ok:false, error:'ขอรหัส OTP บ่อยเกินไป — รอ 10 นาทีแล้วลองใหม่' };
  cache.put(ck, String(n+1), 600);
  var code = ('000000' + (parseInt(Utilities.getUuid().replace(/-/g,'').slice(0,8), 16) % 1000000)).slice(-6);
  cache.put('pbsotp_' + emp + '_' + reqNo, JSON.stringify({ h:otpHash(code, emp, reqNo), n:0 }), PBS_OTP_TTL);
  try {
    MailApp.sendEmail(to, 'รหัส OTP ดาวน์โหลดเอกสารสับเปลี่ยนมิเตอร์ ' + reqNo,
      'รหัส OTP ของท่านคือ ' + code + '\n\nใช้ดาวน์โหลดเอกสารสับเปลี่ยนมิเตอร์ของคำขอ ' + reqNo + ' (ใช้ได้ 1 ครั้ง หมดอายุใน ' + (PBS_OTP_TTL/60) + ' นาที)\nห้ามบอกรหัสนี้กับผู้อื่น · ถ้าท่านไม่ได้เป็นผู้ขอ ให้เพิกเฉยและแจ้ง Admin\n\nระบบรายงานสถานะคำขอโครงการโซลาร์ภาคประชาชน ปี 2569 กฟน.1');
  } catch (e) { cache.remove('pbsotp_' + emp + '_' + reqNo); return { ok:false, error:'ส่งอีเมลไม่สำเร็จ: ' + e }; }
  logUser(emp, u.name, u.role, '', 'ขอ OTP ดาวน์โหลดเอกสารสับเปลี่ยน ' + reqNo);
  return { ok:true, to:maskEmail(to), ttl:PBS_OTP_TTL };
}
function doPbsFiles(b) {
  var u = getAuthUser(b.emp, b.pw); if (!pbsAllowed(u)) return { ok:false, error:'forbidden' };
  var emp = String(b.emp||'').trim(), reqNo = String(b.reqNo||'').trim();   // ยืนยันตัวตนด้วย OTP ตอน login แล้ว (ไม่ขอ OTP ซ้ำตอนดาวน์โหลด) · ยังบันทึกการดาวน์โหลดทุกครั้ง
  if (!reqNo) return { ok:false, error:'missing reqNo' };
  var rr = pbsReportedRow(reqNo); if (rr.error) return { ok:false, error:rr.error };
  if (!pbsScopeOk(u, rr)) return { ok:false, error:'คำขอนี้ไม่อยู่ในจุดร่วมงานของท่าน หรือบัญชียังไม่ระบุจุดร่วมงาน — ติดต่อ Admin' };
  // รวบรวมไฟล์ข้อ 1–2 (แบบฟอร์ม 2 ใบ) ของคำขอ — ไม่รวมรูปถ่ายมิเตอร์ข้อ 3 (ชื่อ PPIMxxx_<ข้อ>_... · ไม่รวมบัตร ปชช./ภพ.20 · ไฟล์ที่ถูกแทนที่อยู่โฟลเดอร์ย่อย ไม่ถูกนับ)
  var out = [], key2 = reqNo.toUpperCase() + '_', MAXB = 8*1024*1024;
  try {
    var it = DriveApp.getFolderById(PHOTO_FOLDER_ID).getFiles();
    while (it.hasNext()) {
      var f = it.next(), nm = f.getName(), up = nm.toUpperCase();
      if (up.indexOf(key2) !== 0) continue;
      var k = up.slice(key2.length).charAt(0);
      if ('12'.indexOf(k) < 0 || !/[_.]/.test(up.slice(key2.length+1, key2.length+2))) continue;
      var mime = f.getMimeType();
      var item = { slot:Number(k), name:nm, mime:mime, size:f.getSize() };
      if (f.getSize() <= MAXB && (mime.indexOf('image/') === 0 || mime === 'application/pdf')) item.data = 'data:' + mime + ';base64,' + Utilities.base64Encode(f.getBlob().getBytes());
      out.push(item);
    }
  } catch (e) { return { ok:false, error:String(e) }; }
  if (!out.length) return { ok:false, error:'ไม่พบเอกสารแนบของคำขอนี้ — แจ้ง ผมต. แนบเอกสาร' };
  out.sort(function(a,c){ return a.slot - c.slot; });
  // บันทึกการดาวน์โหลด (ครั้งแรก/ล่าสุด/จำนวนครั้ง/ผู้ดาวน์โหลด)
  var sh = rr.sh, h = rr.h, fr = rr.row;
  function ensureCol(nm){ var i=colIndex(h,nm); if(i<0){ i=h.length; sh.getRange(1,i+1).setValue(nm); h.push(nm);} return i; }
  var iF = ensureCol(COL_PBS_DL_FIRST), iL = ensureCol(COL_PBS_DL_LAST), iN = ensureCol(COL_PBS_DL_N), iB = ensureCol(COL_PBS_DL_BY);
  var cur = sh.getRange(fr+1, 1, 1, h.length).getValues()[0], now = new Date();
  if (!String(cur[iF]||'').trim()) sh.getRange(fr+1, iF+1).setValue(now);
  sh.getRange(fr+1, iL+1).setValue(now);
  sh.getRange(fr+1, iN+1).setValue((Number(cur[iN])||0) + 1);
  sh.getRange(fr+1, iB+1).setValue(u.name + ' (' + emp + ')');
  logUser(emp, u.name, u.role, '', 'ดาวน์โหลดเอกสารสับเปลี่ยน ' + reqNo + ' (' + out.length + ' ไฟล์)');
  return { ok:true, files:out };
}

// ดึงไฟล์แนบของคำขอจาก Drive (บัตร ปชช./ภพ.20/รูป) ส่งเป็น base64 — ไฟล์ไม่ต้องแชร์สาธารณะ (Apps Script อ่านในฐานะเจ้าของ)
function doGetFiles(b) {
  var reqNo = String(b.reqNo||'').trim();
  if (!isCaOrAdmin(b.emp, b.pw)) {   // ผบส. · ผบร. (เพิ่ม 28 ธ.ค. 2569) · ผบง. (เพิ่ม 29 ธ.ค. 2569 — ผู้ใส่เลข Vendor/VAT) ดูได้เฉพาะคำขอในจุดร่วมงานของตน
    var u0 = getAuthUser(b.emp, b.pw), hub0 = u0 && (isPbsKind(u0.role) || /ผบร|ผบง/.test(String(u0.role||''))) ? (canonHub(u0.hub)||'') : '';
    if (!hub0 || hub0 === CENTRAL_HUB || !reqNo) return { ok:false, error:'forbidden' };
    var sh0 = sheet(MAIN_TAB); if (!sh0) return { ok:false, error:'forbidden' };
    var d0 = sh0.getDataRange().getValues(), iR0 = colIndex(d0[0],'เลขที่คำขอ'), hc0 = hubCols(d0[0]), okRow = false;
    for (var q=1;q<d0.length;q++) if (String(d0[q][iR0]).trim() === reqNo) { okRow = rowHub(d0[q], hc0) === hub0; break; }
    if (!okRow) return { ok:false, error:'forbidden' };
  }
  if (!reqNo) return { ok:false, error:'missing reqNo' };
  var out = [];
  var key = reqNo.toUpperCase();
  try {
    var folder = DriveApp.getFolderById(PHOTO_FOLDER_ID);
    var MAXB = 8*1024*1024;   // ข้ามไฟล์ใหญ่กว่า 8MB (กัน payload บวม)
    var it = folder.getFiles();   // ไล่อ่านทุกไฟล์ในโฟลเดอร์ แล้วเทียบชื่อเอง (ทนทานกว่า search query)
    while (it.hasNext()) {
      var f = it.next();
      var nm = f.getName();
      if (nm.toUpperCase().indexOf(key) < 0) continue;   // ชื่อไฟล์ต้องมีเลขคำขอ
      var size = f.getSize();
      var mime = f.getMimeType();
      var item = { name:nm, mime:mime, id:f.getId(), url:f.getUrl(), size:size };
      if (size <= MAXB && (mime.indexOf('image/')===0 || mime==='application/pdf')) {
        item.data = 'data:' + mime + ';base64,' + Utilities.base64Encode(f.getBlob().getBytes());
      }
      out.push(item);
    }
  } catch(e) { return { ok:false, error:String(e) }; }
  return { ok:true, files:out };
}

// ย้อนสถานะสับเปลี่ยน (เฉพาะ Admin): รอ ผบส. (ขั้น 9) → รอสับเปลี่ยน (ขั้น 8) + ล้างวันที่รายงาน
// แนบเอกสารการสับเปลี่ยนใหม่ (แนบผิด) พร้อมเหตุผล — งานที่รายงานแล้ว (รอ ผบส.) เท่านั้น
// สิทธิ์: Admin / ผมต. จุดกลาง กบล. = ทุกจุด · ผมต. = เฉพาะจุดร่วมงานของตน · ผซฟ. ไม่ได้
// ไฟล์เดิมของข้อที่แทนที่ ย้ายไปโฟลเดอร์ย่อย "เอกสารที่ถูกแทนที่" (ไม่ลบ · หน้าเว็บไม่แสดง) · บันทึกแถวใหม่ใน tab ผลสับเปลี่ยน + เหตุผล
var REPLACED_FOLDER = 'เอกสารที่ถูกแทนที่';
function doRedoc(b) {
  var u = getAuthUser(b.emp, b.pw); if (!u) return { ok:false, error:'forbidden' };
  var rl = String(u.role||''), isAdm = rl.toLowerCase().indexOf('admin') >= 0;
  if (!isAdm && rl.indexOf('ผซฟ') >= 0) return { ok:false, error:'ผซฟ. แก้ไขเอกสารไม่ได้' };
  var reqNo = String(b.reqNo||'').trim(), reason = String(b.reason||'').trim();
  if (!reqNo) return { ok:false, error:'missing reqNo' };
  if (reason.length < 3) return { ok:false, error:'กรุณาระบุเหตุผลการแก้ไขเอกสาร' };
  var photos = (b.photos instanceof Array) ? b.photos : [];
  if (!photos.length) return { ok:false, error:'ยังไม่ได้แนบเอกสารใหม่' };
  var sh = sheet(MAIN_TAB); if (!sh) return { ok:false, error:'ไม่พบแท็บ '+MAIN_TAB };
  var data = sh.getDataRange().getValues(), h = data[0];
  var iReq = colIndex(h,'เลขที่คำขอ'), iSw = colIndex(h, COL_SWAP_STATUS), row = null;
  for (var r=1;r<data.length;r++){ if (String(data[r][iReq]).trim() === reqNo) { row = data[r]; break; } }
  if (!row) return { ok:false, error:'ไม่พบคำขอ '+reqNo };
  if (iSw < 0 || !String(row[iSw]||'').trim()) return { ok:false, error:'คำขอนี้ยังไม่ได้รายงานผลสับเปลี่ยน — ใช้การรายงานผลตามปกติ' };
  var myHub = canonHub(u.hub) || '';
  if (!isAdm && myHub !== CENTRAL_HUB && rowHub(row, hubCols(h)) !== myHub) return { ok:false, error:'คำขอนี้ไม่อยู่ในจุดร่วมงานของท่าน' };
  // ย้ายไฟล์เดิมของข้อที่แทนที่ (ชื่อ PPIMxxx_<ข้อ>_... หรือ PPIMxxx_<ข้อ>.ext)
  var slots = {}; photos.forEach(function(p){ var m = String(p && p.tag || '').match(/^(\d)/); if (m) slots[m[1]] = true; });
  var folder = DriveApp.getFolderById(PHOTO_FOLDER_ID), moved = 0;
  var it2 = folder.getFoldersByName(REPLACED_FOLDER), old = it2.hasNext() ? it2.next() : folder.createFolder(REPLACED_FOLDER);
  var ts = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMdd_HHmm'), key = reqNo.toUpperCase() + '_';
  var files = folder.getFiles();
  while (files.hasNext()) {
    var f = files.next(), nm = f.getName(), up = nm.toUpperCase();
    if (up.indexOf(key) !== 0) continue;
    var k = up.slice(key.length).charAt(0);
    if (!slots[k] || !/[_.]/.test(up.slice(key.length+1, key.length+2))) continue;
    try { f.setName('แทนที่' + ts + '_' + nm); f.moveTo(old); moved++; } catch (e) {}
  }
  var links = savePhotos(photos, reqNo);
  var log = sheet(LOG_TAB);
  if (log) {
    var lh = log.getRange(1, 1, 1, Math.max(1, log.getLastColumn())).getValues()[0], iNote = -1;
    for (var c=0;c<lh.length;c++) if (String(lh[c]).trim() === 'หมายเหตุ') iNote = c;
    if (iNote < 0) { iNote = lh.length; log.getRange(1, iNote+1).setValue('หมายเหตุ'); }
    var rowOut = [ new Date(), reqNo, '', '', '', '', '', '', String(b.emp||''), String(b.name||u.name||''), links.join('\n') ];
    while (rowOut.length < iNote) rowOut.push('');
    rowOut[iNote] = 'แก้ไขเอกสารข้อ ' + Object.keys(slots).sort().join(', ') + ' · เหตุผล: ' + reason.slice(0, 300);
    log.appendRow(rowOut);
  }
  logUser(b.emp, b.name || u.name, rl, u.hub, 'แก้ไขเอกสารสับเปลี่ยน ' + reqNo + ' ข้อ ' + Object.keys(slots).sort().join(',') + ' · ' + reason.slice(0, 120));
  return { ok:true, saved:links.length, replaced:moved };
}
// ประวัติการแก้ไขเอกสารสับเปลี่ยน (Admin) — แถวใน tab ผลสับเปลี่ยนที่คอลัมน์ "หมายเหตุ" ขึ้นต้น "แก้ไขเอกสาร"
function doGetRedocLogs(b) {
  if (!isAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var lg = sheet(LOG_TAB); if (!lg) return { ok:true, rows:[] };
  var d = lg.getDataRange().getValues(), h = d[0], iNote = -1;
  for (var c=0;c<h.length;c++) if (String(h[c]).trim() === 'หมายเหตุ') iNote = c;
  if (iNote < 0) return { ok:true, rows:[] };
  var tz = Session.getScriptTimeZone(), out = [];
  for (var r=1;r<d.length;r++){
    var note = String(d[r][iNote]||''); if (note.indexOf('แก้ไขเอกสาร') !== 0) continue;
    var m = note.match(/^แก้ไขเอกสารข้อ\s*([^·]*)·\s*เหตุผล:\s*([\s\S]*)$/);
    out.push({ time: d[r][0] instanceof Date ? Utilities.formatDate(d[r][0], tz, 'yyyy-MM-dd HH:mm:ss') : String(d[r][0]),
      reqNo:String(d[r][1]||''), emp:String(d[r][8]||''), name:String(d[r][9]||''), files:String(d[r][10]||'').split('\n').filter(String),
      slots: m ? m[1].trim() : '', reason: m ? m[2].trim() : note });
  }
  return { ok:true, rows: out.slice(-1000) };
}
function doRevert(b) {
  if (!isAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var reqNo = String(b.reqNo||'').trim();
  if (!reqNo) return { ok:false, error:'missing reqNo' };
  var sh = sheet(MAIN_TAB);
  if (!sh) return { ok:false, error:'ไม่พบแท็บ '+MAIN_TAB };
  var data = sh.getDataRange().getValues(), h = data[0];
  var iReq = colIndex(h,'เลขที่คำขอ');
  if (iReq < 0) return { ok:false, error:'ไม่พบคอลัมน์ เลขที่คำขอ' };
  var foundRow = -1;
  for (var r=1;r<data.length;r++){ if (String(data[r][iReq]).trim() === reqNo) { foundRow = r; break; } }
  if (foundRow < 0) return { ok:false, error:'ไม่พบคำขอ '+reqNo };
  // ⚠️ ไม่แตะ "สถานะคำขอ" ของ PPIM — แค่ล้างคอลัมน์ของระบบเราเอง
  var iSwapStatus = colIndex(h, COL_SWAP_STATUS);
  if (iSwapStatus >= 0) sh.getRange(foundRow+1, iSwapStatus+1).setValue('');   // ล้างสถานะการสับเปลี่ยน (ระบบ)
  var iSwapDate = colIndex(h, COL_SWAP_DATE);
  if (iSwapDate >= 0) sh.getRange(foundRow+1, iSwapDate+1).setValue('');       // ล้างวันที่รายงานสับเปลี่ยน
  logUser(b.emp, b.name, 'Admin', '', 'ย้อนสถานะสับเปลี่ยน ' + reqNo);
  logReqChange(b.emp, b.name, 'Admin', 'ย้อนสถานะสับเปลี่ยน', [reqNo], 'ล้างสถานะ/วันที่รายงานสับเปลี่ยน');
  return { ok:true };
}

// พักสถานะสับเปลี่ยน (เฉพาะ Admin): รายที่รายงานก่อนบันทึกผลจัดสรร → ย้ายสถานะ/วันที่ไปคอลัมน์ "พักไว้" แล้วล้างของเดิม
// → กลับไปรอที่ขั้น 2 · เมื่อ ผมต.กบล. บันทึกผลจัดสรร (doAllocDone) ระบบคืนสถานะตามชีตให้เอง · ไม่ลบข้อมูล/รูปที่แนบ
function doHoldSwap(b) {
  if (!isAdmin(b.emp, b.pw)) return { ok:false, error:'forbidden' };
  var reqNos = b.reqNos || [];
  if (!reqNos.length) return { ok:false, error:'ไม่มีเลขคำขอ' };
  var sh = sheet(MAIN_TAB); if (!sh) return { ok:false, error:'ไม่พบแท็บ '+MAIN_TAB };
  var data = sh.getDataRange().getValues(), h = data[0];
  var iReq = colIndex(h,'เลขที่คำขอ'); if (iReq < 0) return { ok:false, error:'ไม่พบคอลัมน์ เลขที่คำขอ' };
  function ensureCol(nm){ var i=colIndex(h,nm); if(i<0){ i=h.length; sh.getRange(1,i+1).setValue(nm); h.push(nm);} return i; }
  var iS = colIndex(h,COL_SWAP_STATUS), iD = colIndex(h,COL_SWAP_DATE), iAlloc = colIndex(h,COL_ALLOC_DATE);
  if (iS < 0) return { ok:false, error:'ยังไม่มีคอลัมน์สถานะสับเปลี่ยน (ยังไม่มีใครรายงาน)' };
  var iHS = ensureCol(COL_SWAP_STATUS_HOLD), iHD = ensureCol(COL_SWAP_DATE_HOLD);
  var set = {}; reqNos.forEach(function(x){ set[String(x).trim()] = true; });
  var held = [], skipAlloc = [], skipNone = [], found = {};
  for (var r=1;r<data.length;r++){
    var rq = String(data[r][iReq]).trim(); if (!set[rq]) continue;
    found[rq] = true;
    if (iAlloc >= 0 && String(data[r][iAlloc]||'').trim()) { skipAlloc.push(rq); continue; }   // จัดสรรแล้ว = รายงานถูกต้อง ไม่พัก
    if (!String(data[r][iS]||'').trim()) { skipNone.push(rq); continue; }                          // ยังไม่ได้รายงาน
    sh.getRange(r+1, iHS+1).setValue(data[r][iS]); sh.getRange(r+1, iS+1).setValue('');
    if (iD >= 0) { sh.getRange(r+1, iHD+1).setValue(data[r][iD]); sh.getRange(r+1, iD+1).setValue(''); }
    held.push(rq);
  }
  var missing = Object.keys(set).filter(function(k){ return !found[k]; });
  logReqChange(b.emp, b.name, 'Admin', 'พักสถานะสับเปลี่ยน (รายงานก่อนจัดสรร → กลับขั้น 2)', held, 'เก็บสถานะเดิมไว้ในคอลัมน์ "พักไว้" · คืนอัตโนมัติเมื่อบันทึกผลจัดสรร');
  logUser(b.emp, b.name, 'Admin', '', 'พักสถานะสับเปลี่ยน ' + held.length + ' ราย');
  return { ok:true, held:held.length, skipAlloc:skipAlloc, skipNone:skipNone, missing:missing };
}

// อัปโหลด base64 dataURL เข้าโฟลเดอร์ Drive "PPIM_Meter_Photos" (สร้างให้อัตโนมัติ) คืน array ลิงก์
// รองรับ 2 รูปแบบ: string dataURL (รูปแบบเดิม) หรือ {tag, data} (เอกสารแนบ 3 ช่อง) · รับทั้งรูปและ PDF
function savePhotos(photos, reqNo) {
  var links = [];
  if (!photos || !photos.length) return links;
  var folder = DriveApp.getFolderById(PHOTO_FOLDER_ID);   // โฟลเดอร์ที่กำหนด
  for (var i=0; i<photos.length && i<5; i++) {
    var item = (typeof photos[i] === 'string') ? { data: photos[i], tag: '' } : (photos[i] || {});
    var m = String(item.data || '').match(/^data:([\w\/\-\.+]+);base64,(.+)$/);
    if (!m) continue;
    var mime = m[1].toLowerCase();
    var ext = mime === 'application/pdf' ? '.pdf' : (mime.indexOf('png') >= 0 ? '.png' : '.jpg');
    // ชื่อไฟล์: PPIMxxxxx_<tag>.ext เช่น PPIM1A600025_1_แบบฟอร์มตรวจสอบขอขนาน.pdf (ไม่มี tag → _1,_2,...)
    var name = reqNo + '_' + (item.tag ? String(item.tag) : String(i+1)) + ext;
    var blob = Utilities.newBlob(Utilities.base64Decode(m[2]), mime, name);
    var file = folder.createFile(blob);
    try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch(e){}
    links.push(file.getUrl());
  }
  return links;
}

/**
 * 🔧 ฟังก์ชันทดสอบสิทธิ์ Drive — เลือกฟังก์ชันนี้ในเมนู แล้วกด ▶ Run
 * จะเด้งขอสิทธิ์ Google Drive → กด Allow ให้ครบ → error เรื่องรูปจะหาย
 * ถ้า Run แล้วขึ้นชื่อโฟลเดอร์ใน Execution log = สิทธิ์ครบ + เข้าถึงโฟลเดอร์ได้
 * ถ้าขึ้น "not found / no permission" หลัง Allow = โฟลเดอร์ไม่ได้แชร์ให้บัญชีนี้
 */
// ทดสอบค้นไฟล์ของคำขอ — เปลี่ยน REQ เป็นเลขคำขอจริง แล้วกด Run ดู Execution log
function testFindFiles() {
  var REQ = 'PPIM1A600025';   // ← เปลี่ยนเป็นเลขคำขอที่อยากทดสอบ
  var folder = DriveApp.getFolderById(PHOTO_FOLDER_ID);
  var it = folder.getFiles(); var n=0;
  while (it.hasNext()) { var f=it.next(); if(f.getName().toUpperCase().indexOf(REQ.toUpperCase())>=0){ n++; Logger.log('เจอ: '+f.getName()+' ('+f.getMimeType()+')'); } }
  Logger.log('รวมไฟล์ที่ชื่อมี '+REQ+' = '+n+' ไฟล์ · โฟลเดอร์: '+folder.getName());
}
// ===== อีเมลแจ้ง Admin เมื่อมีผู้ลงทะเบียนใหม่ =====
// รายชื่ออีเมลอยู่ที่ tab "ตั้งค่า" แถวที่คอลัมน์ A = NOTIFY_LABEL (คอลัมน์ B ใส่หลายอีเมลคั่นด้วย , ได้) — แก้ได้ไม่ต้อง redeploy
// ยังไม่มีแถวนี้ → สร้างให้อัตโนมัติ โดยใส่อีเมลเจ้าของสคริปต์ (บัญชีที่ deploy) เป็นค่าเริ่มต้น · เว้นว่าง = ปิดการแจ้งเตือน
var NOTIFY_LABEL = 'อีเมลแจ้งเตือนผู้ลงทะเบียนใหม่';
var DASHBOARD_URL = 'https://pasasorn.github.io/ppim-solar-2569/';
function getNotifyEmails() {
  var t = SpreadsheetApp.openById(SHEET_ID).getSheetByName('ตั้งค่า');
  if (!t) { getAdminSecret(); t = SpreadsheetApp.openById(SHEET_ID).getSheetByName('ตั้งค่า'); }
  var v = t.getDataRange().getValues();
  for (var r=0;r<v.length;r++) if (String(v[r][0]).trim() === NOTIFY_LABEL) return String(v[r][1]||'');
  var me = ''; try { me = Session.getEffectiveUser().getEmail(); } catch (e) {}
  t.appendRow([NOTIFY_LABEL, me]);
  return me;
}
function notifyAdminsNewReg(u) {
  try {
    var to = getNotifyEmails().split(/[,;\s]+/).filter(function(x){ return /@/.test(x); }).join(',');
    if (!to) return;
    var esc = function(x){ return String(x||'-').replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); };
    var link = DASHBOARD_URL + '#approve';
    MailApp.sendEmail({
      to: to,
      subject: '🔔 มีผู้ลงทะเบียนใหม่รออนุมัติ: ' + u.name + ' (' + u.role + ')',
      htmlBody: '<div style="font-family:Sarabun,Tahoma,sans-serif;font-size:15px">'
        + '<p>มีผู้ลงทะเบียนใช้งาน Dashboard โซลาร์ภาคประชาชน ปี 2569 รออนุมัติ</p>'
        + '<table cellpadding="4" style="border-collapse:collapse">'
        + '<tr><td><b>รหัสพนักงาน</b></td><td>' + esc(u.emp) + '</td></tr>'
        + '<tr><td><b>ชื่อ-สกุล</b></td><td>' + esc(u.name) + '</td></tr>'
        + '<tr><td><b>ตำแหน่ง</b></td><td>' + esc(u.role) + '</td></tr>'
        + '<tr><td><b>สังกัด</b></td><td>' + esc(u.dept) + '</td></tr>'
        + '<tr><td><b>จุดร่วมงาน</b></td><td>' + esc(u.hub) + '</td></tr>'
        + (u.photoUrl ? '<tr><td><b>รูปถ่าย</b></td><td><a href="' + esc(u.photoUrl) + '">เปิดรูปใน Drive</a></td></tr>' : '')
        + '</table>'
        + '<p><a href="' + link + '" style="display:inline-block;background:#6B2C91;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold">👤 เปิดหน้าอนุมัติ</a></p>'
        + '<p style="color:#888;font-size:12px">เข้าสู่ระบบด้วยบัญชี Admin แล้วระบบจะพาไปหน้าอนุมัติ · เปลี่ยนผู้รับอีเมลได้ที่ tab "ตั้งค่า" แถว "' + NOTIFY_LABEL + '"</p></div>',
      name: 'PPIM Solar Dashboard'
    });
  } catch (e) { Logger.log('ส่งอีเมลแจ้ง Admin ไม่สำเร็จ: ' + e.message); }
}
// กด Run ครั้งแรกหลังวางโค้ด เพื่ออนุญาตสิทธิ์ส่งอีเมล (MailApp) แล้วเช็กกล่องจดหมาย
function testMail() {
  Logger.log('ผู้รับ: ' + getNotifyEmails() + ' · โควตาอีเมลเหลือวันนี้: ' + MailApp.getRemainingDailyQuota());
  notifyAdminsNewReg({ emp:'TEST', name:'ทดสอบ ระบบแจ้งเตือน', role:'ผมต.', dept:'ทดสอบ', hub:'กฟจ.ลำปาง', photoUrl:'' });
  return 'OK';
}

// 🔎 ตรวจสิทธิ์ที่บัญชีเจ้าของสคริปต์ (Execute as Me) เข้าถึงชีต/โฟลเดอร์ที่ระบบใช้ — กด Run ในตัวแก้ไข Apps Script แล้วดู Execution log
//   ใช้เมื่อขึ้น "Exception: คุณไม่มีสิทธิ์เข้าถึงเอกสารที่ต้องการ" (บรรทัดที่ขึ้น ✗ = เอกสารที่บัญชีนี้เปิด/แก้ไม่ได้)
function diagAccess() {
  var sheets = [['SHEET_ID (ชีตมิเตอร์/พนักงาน)', SHEET_ID, true], ['SLA_SHEET_ID', SLA_SHEET_ID, false], ['TAX_SHEET_ID (PPIM02-1)', TAX_SHEET_ID, false], ['CM_SHEET_ID (เชียงใหม่)', CM_SHEET_ID, true]];
  sheets.forEach(function (x) {
    try {
      var ss = SpreadsheetApp.openById(x[1]);
      var acc = '';
      Logger.log('✓ ' + x[0] + ' เปิดได้ · ' + ss.getSheets().length + ' แท็บ' + acc + (x[2] ? ' (ต้องมีสิทธิ์แก้ไข)' : ''));
    } catch (e) { Logger.log('✗ ' + x[0] + ' เปิดไม่ได้: ' + e.message); }
  });
  [['PHOTO_FOLDER_ID', PHOTO_FOLDER_ID], ['SIGN_FOLDER_ID', SIGN_FOLDER_ID]].forEach(function (x) {
    try { Logger.log('✓ ' + x[0] + ' เปิดได้ · ' + DriveApp.getFolderById(x[1]).getName()); }
    catch (e) { Logger.log('✗ ' + x[0] + ' เปิดไม่ได้: ' + e.message); }
  });
}
// ทดสอบ "เขียน" จริง (สร้างแล้วลบทิ้งทันที): ชีตหลัก, โฟลเดอร์รูป, โฟลเดอร์ลายเซ็น
function diagWrite() {
  var ss, step = 'เปิดชีต';
  try {
    ss = SpreadsheetApp.openById(SHEET_ID);
    Logger.log('ชีตหลัก: "' + ss.getName() + '" · รหัสขึ้นต้น ' + SHEET_ID.slice(0, 8) + '… · ' + ss.getUrl());
    var fl = DriveApp.getFileById(SHEET_ID);
    Logger.log('เจ้าของ: ' + (fl.getOwner() ? fl.getOwner().getEmail() : '(ไม่ทราบ/Shared drive)') + ' · แชร์: ' + fl.getSharingAccess() + '/' + fl.getSharingPermission());
  } catch (e) { Logger.log('(ข้อมูลไฟล์) ' + e.message); }
  try {
    step = 'ตั้งค่าเซลล์'; var sh = ss.getSheets()[0], r = sh.getRange(sh.getMaxRows(), sh.getMaxColumns()), v = r.getValue(); r.setValue(v);
    Logger.log('✓ เขียนค่าในเซลล์ได้ (แท็บ ' + sh.getName() + ')');
    step = 'สร้างแท็บ'; var t = ss.insertSheet('__diag_tmp');
    step = 'ลบแท็บ'; ss.deleteSheet(t);
    Logger.log('✓ สร้าง/ลบแท็บทดสอบได้');
  } catch (e) { Logger.log('✗ เขียนชีตหลักไม่ได้ ตอน "' + step + '": ' + e.message); }
  [['PHOTO_FOLDER_ID', PHOTO_FOLDER_ID], ['SIGN_FOLDER_ID', SIGN_FOLDER_ID]].forEach(function (x) {
    try {
      var f = DriveApp.getFolderById(x[1]).createFile(Utilities.newBlob('t', 'text/plain', '__diag.txt'));
      f.setTrashed(true); Logger.log('✓ เขียนโฟลเดอร์ ' + x[0] + ' ได้');
    } catch (e) { Logger.log('✗ เขียนโฟลเดอร์ ' + x[0] + ' ไม่ได้: ' + e.message); }
  });
}
function testDrive() {
  var folder = DriveApp.getFolderById(PHOTO_FOLDER_ID);
  Logger.log('✅ เข้าถึงโฟลเดอร์ได้: ' + folder.getName());
  // ทดลองสร้าง+ลบไฟล์เปล่า เพื่อยืนยันสิทธิ์เขียน
  var f = folder.createFile(Utilities.newBlob('test','text/plain','__perm_test.txt'));
  Logger.log('✅ สร้างไฟล์ทดสอบได้: ' + f.getName());
  f.setTrashed(true);
  return 'OK';
}


// ===== ติดตามงาน กฟจ.เชียงใหม่ (ชีต "ข้อมูล solar ปี 69 เชียงใหม่1 สารภี") =====
// อ่าน: ทุกคน (ไม่ login = ปิดบังชื่อ/เบอร์/BP/CA เป็น XX) · แก้ไข: ต้อง login + OTP (token) เท่านั้น · แก้ได้เฉพาะคอลัมน์ L–N (ลงทะเบียน E-Service)
var CM_SHEET_ID = '1o2UyXC9NzalbUNn0ao9letP1-rFtX4_U9HX64b7vy9E';
var CM_TABS = ['กฟจ.ชม', 'กฟส.สารภี'];
var CM_COL = { reqNo:0, contract:1, office:2, name:3, tel1:4, tel2:5, bp:6, ca20:7, ca82:8, vendor:9, swapDate:10, eservice:11, regDate:12, regResult:13, checkDate:14, mtReq:15, cod:16 };
// ผู้ใช้ที่ยืนยันตัวตนแล้ว (Admin = รหัสผ่าน · อื่น ๆ = OTP → token) → คืน user หรือ null
function cmAuth(b) {
  if (!b || !b.emp) return null;
  var u = getAuthUser(b.emp, b.pw);
  if (!u) return null;
  if (!isAdminRole(u.role) && !tokOk(b.emp, b.tok)) return null;
  return u;
}
function cmOptions(sh, col) {   // ตัวเลือก dropdown ของคอลัมน์ (อ่านจาก data validation ของชีต)
  try {
    var dv = sh.getRange(2, col + 1).getDataValidation(); if (!dv) return [];
    var t = dv.getCriteriaType(), v = dv.getCriteriaValues();
    if (t === SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) return (v[0] || []).map(String);
    if (t === SpreadsheetApp.DataValidationCriteria.VALUE_IN_RANGE) return v[0].getValues().map(function(r){ return String(r[0]); }).filter(String);
  } catch (e) {}
  return [];
}
function doCmTrack(b) {
  var u = cmAuth(b), masked = !u, ss;
  try { ss = SpreadsheetApp.openById(CM_SHEET_ID); } catch (e) { return { ok:false, error:'เปิดชีตติดตามงานไม่ได้ — ตรวจว่าบัญชี deploy เข้าถึงชีตนี้ได้ (' + String(e && e.message || e) + ')' }; }
  var rows = [], opts = { eservice:[], regResult:[] }, tabs = [], i, r, c;
  CM_TABS.forEach(function(tn) {
    var sh = ss.getSheetByName(tn); if (!sh) return;
    tabs.push(tn);
    var v = sh.getDataRange().getDisplayValues();
    if (!opts.eservice.length) opts.eservice = cmOptions(sh, CM_COL.eservice);
    if (!opts.regResult.length) opts.regResult = cmOptions(sh, CM_COL.regResult);
    for (i = 1; i < v.length; i++) {
      var no = String(v[i][CM_COL.reqNo] || '').trim().toUpperCase();
      if (!/^PPIM/.test(no)) continue;
      var o = { tab:tn, row:i + 1 };
      for (var k in CM_COL) o[k] = String(v[i][CM_COL[k]] || '').trim();
      o.reqNo = no;
      if (masked) {
        o.name = o.name ? maskPersonName(o.name) : '';
        ['tel1','tel2','bp','ca20','ca82','vendor','contract'].forEach(function(f){ if (o[f]) o[f] = 'XX'; });
      }
      rows.push(o);
    }
  });
  return { ok:true, rows:rows, tabs:tabs, opts:opts, masked:masked, canEdit:!!u, at:new Date().getTime() };
}
// เพิ่มเลขคำขอใหม่ต่อท้ายคอลัมน์ A ของแท็บติดตามงานเชียงใหม่ (พนักงานกรอกผ่าน dashboard) — ต้อง login+token · เฉพาะ Admin/ผซฟ./จุดกลาง/กฟจ.เชียงใหม่ ·
// เลขต้องมีในชีต PPIM หลัก · ห้ามซ้ำ · คัดลอกรูปแบบ/dropdown จากแถวก่อนหน้า · ใส่เฉพาะ A (เลขคำขอ) และ C (กฟฟ.) ไม่ใส่ข้อมูลส่วนบุคคล
function doCmAdd(b) {
  var u = cmAuth(b); if (!u) return { ok:false, error:'session_expired', msg:'ต้อง login (OTP) ก่อนเพิ่มข้อมูล' };
  var reqNo = String(b.reqNo || '').trim().toUpperCase(), tab = String(b.tab || '');
  if (CM_TABS.indexOf(tab) < 0 || !/^PPIM[0-9A-Z]{6,20}$/.test(reqNo)) return { ok:false, error:'เลขที่คำขอไม่ถูกต้อง (ต้องขึ้นต้น PPIM)' };
  var hubU = canonHub(u.hub);
  if (!(isAdminRole(u.role) || String(u.role||'').indexOf('ผซฟ') >= 0 || hubU === CENTRAL_HUB || hubU === 'กฟจ.เชียงใหม่')) return { ok:false, error:'forbidden', msg:'เพิ่มได้เฉพาะ Admin / ผซฟ. / จุดร่วมงาน กฟจ.เชียงใหม่' };
  var main = sheet(MAIN_TAB); if (!main) return { ok:false, error:'ไม่พบแท็บ ' + MAIN_TAB };
  var md = main.getDataRange().getValues(), mh = md[0], iReq = colIndex(mh,'เลขที่คำขอ'), iChk = colIndex(mh,'กฟฟ.ที่ตรวจสอบ'), found = -1, i;
  if (iReq < 0) return { ok:false, error:'ไม่พบคอลัมน์ เลขที่คำขอ' };
  for (i = 1; i < md.length; i++) if (String(md[i][iReq]).trim().toUpperCase() === reqNo) { found = i; break; }
  if (found < 0) return { ok:false, error:'ไม่พบเลขคำขอ ' + reqNo + ' ในชีต PPIM หลัก' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var ss = SpreadsheetApp.openById(CM_SHEET_ID), sh = ss.getSheetByName(tab); if (!sh) return { ok:false, error:'ไม่พบแท็บ ' + tab };
    for (var t = 0; t < CM_TABS.length; t++) {   // ห้ามซ้ำทั้งสองแท็บ
      var s2 = ss.getSheetByName(CM_TABS[t]); if (!s2) continue;
      var a = s2.getRange(1, 1, Math.max(1, s2.getLastRow()), 1).getValues();
      for (i = 0; i < a.length; i++) if (String(a[i][0]).trim().toUpperCase() === reqNo) return { ok:false, error:reqNo + ' มีอยู่แล้วในแท็บ ' + CM_TABS[t] };
    }
    var colA = sh.getRange(1, 1, Math.max(1, sh.getLastRow()), 1).getValues(), last = 1;
    for (i = 0; i < colA.length; i++) if (String(colA[i][0]).trim()) last = i + 1;
    var row = last + 1, w = CM_COL.cod + 1;
    if (last >= 2) { var src = sh.getRange(last, 1, 1, w), dst = sh.getRange(row, 1, 1, w);
      src.copyTo(dst, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false); src.copyTo(dst, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false); }
    sh.getRange(row, CM_COL.reqNo + 1).setValue(reqNo);
    if (iChk >= 0 && String(md[found][iChk]||'').trim()) sh.getRange(row, CM_COL.office + 1).setValue(String(md[found][iChk]).trim());
    var esOpt = cmOptions(sh, CM_COL.eservice), rrOpt = cmOptions(sh, CM_COL.regResult), ph;
    ph = esOpt.filter(function(x){ return /^กรุณาเลือก/.test(x); })[0]; if (ph) sh.getRange(row, CM_COL.eservice + 1).setValue(ph);
    ph = rrOpt.filter(function(x){ return /^กรุณาเลือก/.test(x); })[0]; if (ph) sh.getRange(row, CM_COL.regResult + 1).setValue(ph);
    logUser(b.emp, u.name, u.role, u.hub, 'เพิ่มเลขคำขอในติดตามงาน ' + tab + ' ' + reqNo + ' (แถว ' + row + ')');
    return { ok:true, row:row };
  } finally { lock.releaseLock(); }
}

function doCmSet(b) {
  var u = cmAuth(b); if (!u) return { ok:false, error:'session_expired', msg:'ต้อง login (OTP) ก่อนแก้ไขข้อมูล' };
  var reqNo = String(b.reqNo || '').trim().toUpperCase(), tab = String(b.tab || '');
  if (CM_TABS.indexOf(tab) < 0 || !/^PPIM/.test(reqNo)) return { ok:false, error:'ข้อมูลไม่ถูกต้อง' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = SpreadsheetApp.openById(CM_SHEET_ID).getSheetByName(tab); if (!sh) return { ok:false, error:'ไม่พบแท็บ ' + tab };
    var col = sh.getRange(1, CM_COL.reqNo + 1, sh.getLastRow(), 1).getValues(), row = 0, i;
    for (i = 1; i < col.length; i++) if (String(col[i][0]).trim().toUpperCase() === reqNo) { row = i + 1; break; }
    if (!row) return { ok:false, error:'ไม่พบเลขคำขอ ' + reqNo };
    var changes = [], notes = [];
    function put(field, label, val, list) {
      if (val === undefined || val === null) return;
      val = String(val).trim().slice(0, 60);
      if (!val && list) { for (var q = 0; q < list.length; q++) if (/^กรุณาเลือก/.test(list[q])) { val = list[q]; break; } }   // ล้างค่า = กลับเป็นตัวเลือกตั้งต้นของ dropdown
      if (list && val && list.indexOf(val) < 0) { notes.push(label + ': ค่าไม่อยู่ในตัวเลือก'); return; }
      var rg = sh.getRange(row, CM_COL[field] + 1), old = String(rg.getDisplayValue() || '').trim();
      if (old === val) return;
      rg.setValue(val); changes.push(label + ': ' + (old || '-') + ' → ' + (val || '-'));
    }
    put('eservice', 'ลงข้อมูล E-Service', b.eservice, cmOptions(sh, CM_COL.eservice));
    put('regDate', 'วันที่ลงทะเบียน', b.regDate, null);
    put('regResult', 'ผลการตรวจสอบลงทะเบียน', b.regResult, cmOptions(sh, CM_COL.regResult));
    if (notes.length) return { ok:false, error:notes.join(' · ') };
    if (changes.length) logUser(b.emp, u.name, u.role, u.hub, 'แก้ติดตามงาน ' + tab + ' ' + reqNo + ' · ' + changes.join(' | '));
    return { ok:true, changed:changes.length };
  } finally { lock.releaseLock(); }
}
