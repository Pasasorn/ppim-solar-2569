---
name: otp-login-pdpa
description: แบบแผนระบบ Login ของ Dashboard PPIM Solar (Google Apps Script + Google Sheets) — OTP อีเมล @pea.co.th สำหรับทุกบทบาท, Admin ใช้รหัสพนักงาน+รหัสผ่าน, token/เซสชัน 6 ชม., สิทธิ์ตามบทบาท/จุดร่วมงาน และการปิดบังข้อมูลส่วนบุคคล (PDPA) ฝั่งเซิร์ฟเวอร์. ใช้เมื่อต้องสร้าง/ปรับระบบ login หรือสิทธิ์ของระบบอื่นที่ใช้ Apps Script + Sheet เป็นฐานข้อมูล
---

# Login แบบ OTP อีเมล + สิทธิ์ตามบทบาท + PDPA (อ้างอิงจาก PPIM Solar กฟน.1)

ต้นฉบับ: `apps-script-meter.gs` (ฟังก์ชัน `doPost`, `doLoginOtp`, `doLoginVerify`, `doRegOtp`, `getAuthUser`, `dataScope`, `maskPii`) และ `index.html` (หน้า login, `mmSession`, `meterApi`)

## 1. ภาพรวม
| ผู้ใช้ | วิธียืนยันตัวตน | ได้อะไร |
|---|---|---|
| ทุกบทบาทที่ไม่ใช่ Admin (ผบส./ผมต./กวว./CA ฯลฯ) | รหัสพนักงาน + OTP 6 หลักทางอีเมล `@pea.co.th` | `pw` (รหัสเซสชัน) + `tok` (token) อายุ 6 ชม. |
| Admin | รหัสพนักงาน + รหัสผ่าน (ไม่ใช้ OTP) | ใช้รหัสผ่านในชีต (เก็บเป็น hash) |
| ไม่ได้ login | — | ข้อมูลสาธารณะที่ **ปิดบัง PDPA** (ชื่อคน/บริษัทเป็น XX) |

## 2. ข้อมูลที่ต้องมี (Google Sheet แท็บทะเบียนผู้ใช้)
คอลัมน์: `รหัสพนักงาน`, `ชื่อ-สกุล`, `ตำแหน่ง` (= บทบาท), `สังกัด`, `จุดร่วมงาน`, `password` (hash หรือ `PENDING:`), `อีเมล`, สถานะบัญชี/ผู้อนุมัติ/วันที่อนุมัติ. แท็บ `ตั้งค่า` B1 = รหัสอนุมัติ Admin (อ่านจากชีต ไม่ฝังค่าจริงในโค้ดที่เผยแพร่)

## 3. Flow
**ลงทะเบียน (ครั้งแรก):** `regotp` (ส่ง OTP ไปอีเมล) → `register` พร้อม OTP ถูก = อนุมัติอัตโนมัติ (ไม่ต้องรอ Admin) · Admin ลงทะเบียนด้วยรหัสผ่าน + รหัสอนุมัติ Admin
**Login:** `loginotp` (emp + email) → ส่ง OTP → `loginverify` (emp + email + code) → ตอบ `{name, role, hub, office, pw, tok}`
**เรียก API:** ทุก request แนบ `emp`, `pw`, `tok` → ฝั่งเซิร์ฟเวอร์ตรวจ `getAuthUser` + `tokOk`
 - token หมด/ไม่ถูก: `data` → ลดเป็นข้อมูลสาธารณะ (ล้าง emp/pw) · action อื่น → `session_expired` (ให้ login ใหม่)
 - `NO_TOK_ACTIONS` = action ที่ไม่ต้องมี token (login, loginotp, loginverify, register, regotp, changepw, ticker, ...)

## 4. กฎความปลอดภัยของ OTP
- รูปแบบอีเมลต้องเป็น `@pea.co.th` (regex) · ผูกอีเมลกับรหัสพนักงานครั้งแรก ครั้งต่อไปต้องตรง · 1 อีเมลผูกได้ 1 รหัสพนักงาน
- OTP 6 หลัก สุ่มจาก UUID · เก็บเฉพาะ **hash** (`otpHash(code, emp, email|purpose)`) ใน `CacheService` ไม่เก็บ plain text
- อายุ 5 นาที (`PBS_OTP_TTL=300`) · ใช้ได้ครั้งเดียว (ลบทันทีเมื่อถูก) · ผิดได้ ≤ 5 ครั้ง (`PBS_OTP_MAXTRY`) แล้วต้องขอใหม่
- จำกัดขอ OTP ≤ 5 ครั้ง ต่อช่วง 10 นาที ต่อรหัสพนักงาน (`PBS_OTP_MAXREQ`)
- แสดงอีเมลแบบ mask (`maskEmail`) ในข้อความตอบกลับ/ล็อก
- Token: `Utilities.getUuid()` เก็บที่ `tok_<emp>_<uuid>` TTL 21600 วิ (สูงสุดของ CacheService) · หลายเครื่อง/หลายแท็บพร้อมกันได้ · Admin ล้าง token ของผู้ใช้เพื่อบังคับ login ใหม่ได้
- ทุกเหตุการณ์ (ขอ OTP, ผิด, สำเร็จ, ผูกอีเมล) เขียนล็อก `logUser(emp, name, role, hub, action)`

## 5. สิทธิ์ (`dataScope`)
- `all`: Admin, ผซฟ., กวว., จุดร่วมงานส่วนกลาง
- ที่เหลือ: เห็นเฉพาะ `จุดร่วมงาน` ของตน · ไม่มีจุดร่วมงาน → ปิดบังทั้งหมด
- งานแก้ไขข้อมูลต้องตรวจบทบาทฝั่งเซิร์ฟเวอร์ทุกครั้ง (ห้ามเชื่อ UI) เช่น `isAdmin(emp, pw)`

## 6. PDPA — ปิดบังที่เซิร์ฟเวอร์ (ไม่ใช่แค่หน้าเว็บ)
ผู้ที่ไม่ได้ login หรือ scope ไม่ครอบคลุมแถวนั้น จะได้ข้อมูลที่ถูก mask ตั้งแต่ใน response (`maskPii` ตามชนิดคอลัมน์):
- `name` → `นาย XX XX` (คงคำนำหน้า) · ชื่อนิติบุคคลส่งไป org
- `org` → `บริษัท XX จำกัด` (คงค่า PEA/Vendor/การไฟฟ้า)
- `blank` (ล้าง) / `num` (ตัวเลข)
- ฝั่งหน้าเว็บมี `maskName` สะท้อนกฎเดียวกัน (idempotent) แต่ **ไม่ใช่ตัวป้องกันหลัก**
- API ที่คืนเอกสาร/รายการละเอียด (`allocdocs`, `donedocs`) ต้อง login (`getAuthUser`) เสมอ

## 7. Checklist ย้ายไปใช้กับระบบอื่น
1. สร้างแท็บทะเบียนผู้ใช้ตามข้อ 2 + แท็บ `ตั้งค่า` เก็บ secret (ไม่ฝังค่าจริงใน repo สาธารณะ)
2. คัดลอกชุด OTP/Token (`genOtp`, `otpHash`, `sendOtpMail`, `issueTok`, `tokOk`, `sesPut/sesOk`) และเปลี่ยนชื่อโดเมนอีเมลที่อนุญาตใน `EMAIL_RE`
3. ใส่ gate ใน `doPost` ก่อนเข้า router: ตรวจ `getAuthUser` + `tokOk` ยกเว้น `NO_TOK_ACTIONS`
4. กำหนด `dataScope` ตามโครงสร้างองค์กรของระบบนั้น และ `PII_*_COLS` ตามคอลัมน์ข้อมูลส่วนบุคคลจริง
5. หน้าเว็บ: เก็บ session ใน `sessionStorage`/`localStorage` (emp, pw, tok, role) และจัดการ `session_expired` → เด้งไป login
6. เปิดสิทธิ์ MailApp ให้บัญชี deploy · ชีตเป็น private (ห้ามแชร์แบบ public link)
7. ทดสอบ: OTP ผิดครบ 5 ครั้ง, ขอ OTP เกิน 5 ครั้ง, OTP หมดอายุ, อีเมลไม่ตรงที่ผูก, token หมดอายุ, ผู้ไม่ login เห็น XX ทุกจุด (หน้าเว็บ + export + รายการ)

## 8. ข้อควรระวัง
- CacheService TTL สูงสุด 6 ชม. → ถ้าต้องการเซสชันยาวกว่านี้ต้องเก็บใน Sheet/Properties
- อย่าพิมพ์/คัดลอกรหัสอนุมัติ Admin หรือรหัสผ่านลงแชทหรือเอกสาร
- ข้อมูลจริงของโครงการ ชื่อผู้ใช้ อีเมล ห้ามส่งไปบริการภายนอก
