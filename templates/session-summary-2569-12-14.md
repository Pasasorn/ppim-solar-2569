# สรุปงาน Dashboard PPIM Solar 2569 — 10–14 ธ.ค. 2569 (ต่อจาก `session-summary-2569-12-09.md`)

> Repo: `pasasorn/ppim-solar-2569` · branch `main` · commit ล่าสุด `397d88b` · รายละเอียดระบบอยู่ใน `HANDOFF.md` · skill สรุป login: `skills/otp-login-pdpa/SKILL.md`

## ข้อตกลงการทำงาน (ใช้ต่อในหน้าต่างใหม่)
- ตอบไทย · ถามก่อนถ้ากำกวม · จบทุกคำตอบด้วยตัวเลือก 3 ข้อ · แก้บน `main` ตรวจ syntax แล้ว push (push `.gs` = auto deploy · เช็ก `gh api repos/pasasorn/ppim-solar-2569/actions/runs?per_page=5`)
- แก้ logic ที่ชีตสรุปใช้ → `node tools/build-summary-gs.js` (วาง `apps-script-summary.gs` เอง)
- cloud เข้า Google/Pages ไม่ได้ → ทดสอบด้วย Playwright + route mock · commit ลงท้าย Co-Authored-By/Claude-Session ตามที่ระบบกำหนด · ไม่สร้าง PR ถ้าไม่ถูกขอ
- ห้ามพิมพ์รหัสอนุมัติ Admin (อ่านเองที่ชีต `ตั้งค่า` B1) · ชีตต้อง private

## งานที่เสร็จรอบนี้ (push แล้วทั้งหมด)
| งาน | commit |
|---|---|
| ผบส. ดาวน์โหลดแบบฟอร์มเป็น PDF ไฟล์เดียว ≤4.8 MB · รองรับไฟล์แนบ PDF/รูป (pdf.js) · A4 แนวตั้ง · แนบใน PPIM ได้จริง | fbc809a…a049a79 |
| แท็บ "โซลาร์ลดหย่อนภาษี (VSPP)" ป้ายแดง 🧾 ภาษี + แจ้งเตือน + Export | 2105ea1 |
| PDPA: ชื่อ/บริษัทเป็น XX สำหรับผู้ไม่ login (ฝั่งเซิร์ฟเวอร์) · allocdocs/donedocs ต้อง login | 04faa6c |
| Pipeline: chip ภาษี/50K ต่อขั้น · ป้าย 50K/ภาษี ข้างเลขคำขอทุกรายการ | 2822704, 2570cf3 |
| ตัวกรองโครงการ 2 ข้อ (Solar 50000 / Solar ภาษี · เลือกหลายได้แบบ "หรือ") | 668cb17 |
| ธีมส้มหน้าสถานะงานทั้งหมด · แก้บั๊ก div เกินทำให้เมนูซ้ายไม่เปลี่ยนหน้า | 2ddcca2, f29c4de |
| tag ภาษีจากแท็บ PPIM02-1 (ชีต 1mCtN…) ผ่าน Apps Script `readTax02` · fallback ข้อมูล Excel | c98577d |
| เอา chip/ข้อความ "ต้องดำเนินการ" ออกจาก Pipeline และป้ายข้างเลขคำขอ | e4e1562, 7e393e2 |
| skill สรุประบบ login OTP + สิทธิ์ + PDPA | 80a971d |
| ซ่อนการ์ดภาพรวมโครงการให้เห็นเฉพาะ Admin | 7a2af34 |
| Export งานสับเปลี่ยนมิเตอร์ เพิ่มคอลัมน์โครงการ (Solar 50K / Solar ภาษี) | fab57b5 |
| ผบส.: เลือกใบที่ 1/2 · เลือกหลายคำขอ PPIM ดาวน์โหลดทีเดียว · รวมเป็น ZIP | 19ad9ed, 919e96b, 397d88b |

## ข้อเท็จจริง / การออกแบบสำคัญ
- ป้ายภาษี: แดงเข้มถ้าอยู่ใน PPIM02-1 (เข้าร่วม) · แดงปกติถ้าเป็นภาษีจากไฟล์เดิม · `todoOf`, `taxOf`, `TAX02`, `setTax02`
- 50K นับจาก `is50k` (ช่องโครงการ/ยอดอุดหนุน) ตอนนี้ ~8 ราย
- ZIP ใช้ JSZip จาก jsDelivr · PDF ใช้ jsPDF/pdf.js จาก CDN
- `applyAdminGate()` ควบคุมการแสดง `#sec-overview`

## สิ่งที่ผู้ใช้ต้องทำ / รอยืนยัน
1. บัญชี deploy Apps Script ต้องเปิดชีต PPIM02-1 ได้ (ถ้าไม่ได้ แท็บภาษีจะเตือนสีแดง)
2. กด Ctrl+F5 หลัง deploy · ทดสอบจริงของ ผบส. (ZIP / เลือกหลายคำขอ) กับ PPIM
3. **ปัญหาค้าง:** login หน้าสร้าง CA82 ไม่ได้ — รอข้อความ error/ภาพหน้าจอจากผู้ใช้ (ยังหาสาเหตุไม่เจอ · ฝั่งหน้าเว็บทดสอบผ่าน · deploy ปกติ)
4. วาง `apps-script-summary.gs` ในสคริปต์ชีตสรุป Canva (ถ้าต้องใช้)

## งานถัดไปที่เสนอ
- ไล่ปัญหา login CA82 · ตัวเลือกใบที่ 1/2 ในแบบเลือกหลายคำขอ · จำกัดตัวเลขภาพรวมฝั่ง Apps Script · ซ่อน Pipeline ให้เฉพาะคน login · Export สถิติ login เป็น Excel
