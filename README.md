# Sang TB StudyDesk · ISTQB CTFL v4.0

Web **luyện đề + theo dõi tiến độ** cho kỳ thi ISTQB Foundation (CTFL v4.0).
Chạy offline, mở bằng double-click, **không cần cài đặt, không cần server, không dùng thư viện ngoài**.

- **708 câu hỏi** trích tự động từ 35 file đề gốc (`Theo_Chuong/` + `Bo_de/`, hỗ trợ `.doc` HTML export và `.docx`), có đáp án và lời giải tiếng Việt
- **26 câu “chọn 2 đáp án”** (Which TWO / Choose TWO / select two) được chấm theo **tập hợp**: phải chọn đủ và không thừa
- **34 bộ đề** (23 đề full exam + 11 đề theo chương) → làm lại đúng đề gốc; thẻ đề đã nộp được **đánh dấu ✓** (số lần làm, điểm cao nhất, đạt/chưa đạt)
- **61 hình minh hoạ** (biểu đồ chuyển trạng thái, bảng quyết định…) được trích ra `assets/img/`
- **Tự động lưu** sau mỗi thao tác, kể cả bài đang làm dở
- **Đồng bộ tuỳ chọn qua Google Drive**: đăng nhập tài khoản Google → tiến độ theo bạn từ điện thoại sang máy tính (mỗi tài khoản một bộ dữ liệu riêng)

---

## 1. Cách dùng

Mở file `index.html` bằng trình duyệt (Chrome / Edge / Firefox / Cốc Cốc).
Không cần internet. Dữ liệu lưu trong `localStorage` của trình duyệt.

> ⚠️ Giữ nguyên cấu trúc thư mục khi copy sang máy khác (`index.html` + thư mục `assets/`).

## 2. Cấu trúc

```
Web_Learn/
├─ index.html                            # app shell (mở file này)
├─ assets/
│  ├─ styles.css                        # design system + dark mode + responsive
│  ├─ core.js                           # logic thuần (chấm điểm, SRS, thống kê, migrate, bộ đếm theo thiết bị)
│  ├─ app.js                            # storage + toàn bộ UI
│  ├─ sync.js                           # đồng bộ Google Drive (appDataFolder), tuỳ chọn
│  ├─ bank.js                           # AUTO-GENERATED: 708 câu (26 câu chọn 2 đáp án) + 34 bộ đề
│  └─ img/                              # 61 hình trích từ đề gốc
├─ tools/
│  ├─ extract-bank.js                   # .doc/.docx → bank.js + assets/img + báo cáo QA
│  ├─ selftest.js                       # test logic + bất biến dữ liệu (143 assert)
│  ├─ domtest.js                        # smoke test UI bằng DOM giả lập (156 assert)
│  └─ _inspect.js                       # soi nhanh 1 file đề khi cần debug
├─ reports/bank-qa.md                   # báo cáo chất lượng ngân hàng câu hỏi
├─ Theo_Chuong/ · Bo_de/                # file đề gốc (.doc = HTML export, .docx = Word)
├─ .nojekyll                            # tắt Jekyll build trên GitHub Pages
└─ README.md
```

## 3. Các chế độ làm đề

| Chế độ | Mô tả |
|---|---|
| **Thi thử chuẩn** | Đề trộn ngẫu nhiên, chọn 20–60 câu, có đồng hồ đếm ngược, không xem đáp án khi làm, mốc đạt 65% |
| **Đề gốc** | Làm lại đúng bộ câu của đề FL2024-23 → FL2026-40 (giữ nguyên thứ tự); thẻ đề **đã nộp bài được đánh dấu ✓** kèm số lần làm, điểm cao nhất, đạt/chưa đạt |
| **Theo chương** | Chọn 1 hoặc nhiều chương (1→6) để luyện sâu |
| **Luyện tập** | Hiện đáp án + lời giải ngay khi chọn |
| **Câu từng sai** | Chỉ các câu trong sổ lỗi chưa khắc phục |
| **Đến hạn ôn** | Câu cần ôn theo lịch cách quãng; chọn số câu (tất cả/10/20/30/50) và ngày muốn ôn (mặc định hôm nay) |

Trong khi làm bài: thanh tiến độ, **bảng câu hỏi** (đã làm / chưa làm / đánh dấu), cờ ⚑, xoá lựa chọn, ảnh câu hỏi click để phóng to.

**Câu nhiều đáp án** (26 câu): hiện pill *“Chọn 2 đáp án”*, key phương án bo tròn, bấm để chọn/bỏ chọn và **chặn chọn quá số đáp án**; chỉ khi chọn đủ mới tính “đã trả lời” và hiện lời giải (chế độ luyện tập). Chấm điểm theo tập hợp — đúng khi chọn **đủ và không thừa**.

**Phím tắt:** `1`–`5` hoặc `A`–`E` chọn (câu nhiều đáp án: bấm để chọn/bỏ chọn) · `←` `→` chuyển câu · `F` đánh dấu · `Enter` câu tiếp · `Ctrl`+`Enter` nộp bài · `Esc` đóng ảnh.

## 4. Tự động lưu & phục hồi

- Mỗi lần chọn đáp án / chuyển câu / đánh dấu / nộp bài đều được ghi ngay (debounce 250 ms, ghi ngay với hành động quan trọng).
- **Bài đang làm dở** được lưu cùng đáp án, vị trí câu, cờ và thời gian → tắt máy, mở lại có banner **“Tiếp tục làm”**.
- **3 snapshot** xoay vòng mỗi ngày (phòng hỏng dữ liệu) — khôi phục trong *Dữ liệu & cài đặt*.
- **Xuất / nhập JSON** toàn bộ state; **xuất CSV** lịch sử làm bài; **xuất JSON** riêng câu hỏi tự thêm.
- Dữ liệu v1 (`sangtb_studydesk_v1`) được **tự động migrate** sang v2 khi mở lần đầu, không mất lịch sử.

## 5. Đồng bộ điện thoại ↔ máy tính (tuỳ chọn, Google Drive)

Web vẫn chạy offline như cũ. Khi cần học trên cả điện thoại và máy tính: bấm **Đăng nhập Google** (góc trên phải, hoặc trong *Dữ liệu & cài đặt → Đồng bộ Google Drive*).

- **Mỗi tài khoản Google một bộ dữ liệu riêng** — nhiều người dùng chung một máy/trình duyệt vẫn không giẫm dữ liệu của nhau:
  `localStorage` đổi sang key `sangtb_studydesk_v2:<google_sub>` và dữ liệu nằm trong **một file `istqb-studydesk-v2.json` thuộc thư mục ẩn `appDataFolder`** của Drive người đó (người khác không đọc được).
- **Tự đồng bộ:** ngay sau khi nộp bài (~1,5 s), khi ẩn tab, khi mở lại web — hoặc bấm **Đồng bộ ngay**.
- **Gộp hai chiều, chính xác tuyệt đối:** mỗi bộ đếm lưu **phần đóng góp của từng thiết bị** (`by: {<id-máy>: …}`) nên số liệu **cộng dồn** chứ không "lấy số lớn hơn":
  lượt thi gộp theo `id` · số lần sai / số câu đã làm / phút học / độ phủ = **tổng của mọi máy** · đồng bộ lặp lại nhiều lần **không** làm số tăng ảo (idempotent) · lịch ôn (hộp/ngày) lấy bản mới nhất.
- **Khắc phục & xoá lỗi cũng đồng bộ:** "Đánh dấu đã khắc phục" ghi mốc `fixedAt`, "Xoá lỗi" ghi tombstone `deletedAt` → máy kia theo đúng thứ tự thời gian (không bị bật lại), và câu sẽ quay lại sổ lỗi nếu bạn trả lời sai tiếp.
- **Đẩy lên Drive ngay:** mọi thay đổi (trả lời, khắc phục, ghi nguyên nhân, cài đặt…) tự đẩy sau ~4 giây ngừng thao tác (đang làm bài: ~15 giây), nộp bài thì đẩy ngay.
- **Đẩy / kéo chủ động:** **⬇ Kéo về máy** (chỉ tải Drive → gộp vào máy, **không** ghi lên Drive) · **⬆ Đẩy lên Drive** (kéo → gộp → ghi) · **⇅ Đồng bộ ngay** (làm cả hai) · **↑ Ghi đè Drive** (đẩy tuyệt đối, có xác nhận). Sau mỗi lần, card ghi lại *"Lần cuối: Kéo về · 3 phút trước · +13 câu khắc phục"*.
- **Hội tụ, không "đảo trạng thái":** việc khắc phục / xoá / sai lại đều có **mốc thời gian** (`fixedAt`, `deletedAt`, `lastWrongAt`); merge phân xử **đối xứng** (`merge(a,b) = merge(b,a)`) nên 2 máy luôn về cùng một trạng thái, đồng bộ bao nhiêu lần cũng không đảo qua đảo lại. Dữ liệu cũ không có mốc thì **"đã khắc phục" thắng**.
- **Không đồng bộ:** bài đang làm dở, giao diện sáng/tối, mục tiêu ngày (mỗi máy tự do). Đăng xuất → quay về dữ liệu khách trên máy, dữ liệu trong Drive vẫn còn.

### Cài đặt một lần (~5 phút, chủ web làm)

1. `console.cloud.google.com` → tạo project.
2. **APIs & Services → Library** → bật **Google Drive API**.
3. **OAuth consent screen** → loại *External* → điền tên app + email hỗ trợ → thêm scope `https://www.googleapis.com/auth/drive.appdata` (kèm `openid`, `email`, `profile`).
4. **Credentials → Create credentials → OAuth client ID → Web application**;
   *Authorized JavaScript origins*: `https://sangtb17.github.io` (thêm `http://localhost:8000` nếu chạy local).
5. Copy **Client ID** → dán vào *Dữ liệu & cài đặt → Đồng bộ Google Drive → ô Client ID → **Lưu Client ID***.
   Repo này **đã điền sẵn** Client ID của project `gen-lang-client-0655665590` trong hằng `DEFAULT_CLIENT_ID` (`assets/sync.js`),
   nên chỉ cần bật đúng *Authorized JavaScript origins* ở bước 4.
   > ⚠️ File `client_secret_*.json` tải từ Cloud Console **không** dùng cho web (chỉ cần `client_id`) và **không bao giờ commit** — repo đã có `.gitignore` chặn file này.
6. Chế độ **Testing**: thêm email người dùng vào *Test users* (≤100 người). Muốn mở cho tất cả: **Publish app** (scope `drive.appdata` không nhạy cảm nên duyệt nhanh).

### Hai máy lệch số (câu lỗi / lượt thi / số câu đã làm)

Trong *Dữ liệu & cài đặt → Đồng bộ Google Drive* luôn có:
- **Chip tài khoản + pill trạng thái**: ⚪ *Chưa đăng nhập* · 🟡 *Chưa đồng bộ* · 🔴 *Lỗi đồng bộ* · 🟢 *Đồng bộ 3 phút trước* (kèm `file …` rút gọn).
- **Banner vàng ở đầu trang** khi đồng bộ nền thất bại (máy khác có thể chưa thấy dữ liệu mới) + nút **Thử lại**.
- Nút **⇄ So sánh với Drive**: bảng đối chiếu *Máy này* ↔ *Drive* (câu lỗi chưa khắc phục · tổng sổ lỗi · lượt thi · câu đã làm · phút học), danh sách **câu chỉ có ở máy này / chỉ có trên Drive / khác trạng thái khắc phục**, cùng dự báo "sau khi gộp".
- **↑ Ghi đè Drive**: đẩy dữ liệu *máy này* lên Drive (có xác nhận) — dùng khi Drive bị lệch/hỏng.
- **Tải JSON chẩn đoán**: gói thông tin (email, fileId, lần đồng bộ cuối, lỗi, số liệu 2 phía) để gửi khi cần hỗ trợ.

Quy trình 3 bước khi thấy lệch: ① so **email** ở 2 máy (phải cùng tài khoản) → ② bấm **⇄ So sánh** xem lệch ở dòng nào / câu nào → ③ máy nào đúng thì **⬆ Đẩy lên Drive**, máy kia **⬇ Kéo về máy** (hoặc bấm **⇅ Đồng bộ ngay** ở cả hai — merge đối xứng nên sẽ hội tụ về cùng số). Drive bị hỏng hẳn thì dùng **↑ Ghi đè Drive**.

> Trạng thái khắc phục/xoá lỗi được phân xử theo **mốc thời gian** nên không còn hiện tượng "máy này bấm Đồng bộ lại kéo máy kia ngược về" — mỗi lần đồng bộ chỉ **cộng thêm** dữ liệu mới.

### Giới hạn cần biết

- Access token Google sống ~1 giờ, web tự xin lại **im lặng**. Nếu trình duyệt chặn (Safari chống theo dõi, **in-app browser Zalo/Facebook**) → bấm **Đồng bộ ngay** hoặc mở bằng Chrome/Safari.
- Làm **cùng một câu trên 2 máy trong cùng ngày** → số liệu vẫn **cộng dồn đúng** (mỗi máy giữ phần của mình); chỉ *trạng thái ôn tập* (hộp/ngày đến hạn) là lấy bản mới nhất, nên có thể khác 1 bước nếu 2 máy trả lời lệch nhau trong cùng ngày.
- Người dùng thu hồi quyền → Google xoá file app trong Drive (bản trên máy vẫn còn) → thỉnh thoảng vẫn nên **Sao lưu JSON**.
- Chỉ lúc đồng bộ mới gọi Google; học offline vẫn bình thường.

### Sự cố đăng nhập (xử lý nhanh)

| Hiện tượng | Nguyên nhân & cách xử lý |
|---|---|
| Bấm **Đăng nhập Google** mà **không có cửa sổ nào hiện ra** | Trình duyệt chặn popup. Bấm biểu tượng **popup bị chặn** trên thanh địa chỉ → *Luôn cho phép* cho trang → bấm lại. (Web đã nạp sẵn thư viện Google khi mở trang nên lần bấm **thứ hai** chắc chắn mở.) |
| Popup báo *Access blocked* / *origin_mismatch* | Thêm đúng `https://sangtb17.github.io` vào *Authorized JavaScript origins*; tài khoản phải nằm trong **Test users** nếu app ở chế độ Testing. |
| Báo `invalid_scope` | Chưa thêm scope `https://www.googleapis.com/auth/drive.appdata` trong *OAuth consent screen*. |
| Báo lỗi `Drive API 403/404` | Chưa **Enable Google Drive API** cho project. |
| Mở bằng `file://` / `http://` | Google chặn đăng nhập — phải mở bằng **https** (GitHub Pages). |
| Mở trong **Zalo/Facebook** | In-app browser chặn đăng nhập Google → mở bằng Chrome/Safari. |

Trong *Dữ liệu & cài đặt → Đồng bộ Google Drive* luôn có dòng **Chẩn đoán** (origin · Client ID · thư viện Google · token · lỗi cuối) để biết đang tắc ở đâu; lỗi chi tiết cũng in ra Console (`F12`).

## 6. Theo dõi tiến độ

- **Độ sẵn sàng thi (0–100)** = 50% điểm trung bình 5 bài gần nhất + 30% độ phủ ngân hàng + 20% tỉ lệ đạt mốc 65%.
- **Chuỗi ngày học** liên tiếp, **vòng mục tiêu hôm nay** (mặc định 20 câu/ngày, chỉnh được).
- **Năng lực từng chương**: độ chính xác + độ phủ, chương yếu hiện màu đỏ.
- **Heatmap 12 tuần** (số câu/ngày) và **biểu đồ điểm** theo thời gian (SVG thuần, có mốc 65%).
- **Câu hay sai**: câu có ≥2 lần làm mà độ chính xác < 60% → nút “Luyện nhóm câu này”.
- **Lịch sử** từng lượt thi có nút *Xem* → mở lại đúng bài đó với đáp án đã chọn.
- **Ôn tập cách quãng (Leitner 5 hộp)**: đúng → 1 → 3 → 7 → 14 → 30 ngày; sai → về hộp 1.
  Trang *Ôn tập* cho chọn **số câu** (tất cả/10/20/30/50) và **ngày muốn ôn** (hoặc chip *Hôm nay / +3 ngày / +7 ngày*):
  lấy mọi câu có `due ≤ ngày đã chọn` — chọn hôm nay = ôn đúng lịch, chọn ngày sau = ôn trước câu sắp đến hạn.
  Khi giới hạn số câu, ưu tiên **câu quá hạn lâu nhất → hộp thấp nhất → mã câu**, sau đó mới trộn thứ tự làm bài.
  Tuỳ chọn này dùng chung với chế độ **Đến hạn ôn** ở trang *Làm đề*.

Trả lời đúng/sai được tính vào tiến độ **ngay khi chọn** (không phải chờ nộp bài) — nên có thể thoát giữa bài mà không mất dữ liệu.

## 7. Thêm đề mới

```powershell
# 1) copy file đề vào Bo_de/ hoặc Theo_Chuong/  (.doc = HTML export, .docx = Word)
# 2) chạy lại công cụ trích xuất
node tools/extract-bank.js
# 3) mở lại web — câu mới xuất hiện, tiến độ cũ giữ nguyên (id câu ổn định theo nội dung)
```

Script tự nhận `.doc` (3 định dạng export: v1 `qblock`, v2 `qtext/opt`, Word HTML UTF-8/UTF-16) và `.docx`
(đọc zip thuần Node, không cần thư viện ngoài); nhận marker `[Đáp án đúng]`, `(Đáp án đúng)`, `[DAP AN DUNG]`,
`[BAN DA CHON - DUNG]`; bỏ tiền tố `Đề bài:`; chuyển **bảng Word thành dòng `ô 1 | ô 2 | …`** (giữ xuống dòng khi hiển thị);
tự trích ảnh base64, ảnh rời hoặc ảnh nhúng trong `.docx`; suy ra chương từ `Refer N.x.x`;
dedupe theo nội dung và ghi báo cáo vào `reports/bank-qa.md`.

> File `.mht` (snapshot trang web thi) chỉ để **tham chiếu/đối chiếu đáp án**, không phải nguồn nạp —
> ảnh trong đó trỏ URL online nên không trích offline được.

### Cache & deploy (GitHub Pages)

- Mỗi lần chạy `node tools/extract-bank.js`, script tự gắn `?v=<hash>` vào 4 asset trong `index.html`
  (`styles.css`, `core.js`, `bank.js`, `app.js`) → trình duyệt buộc tải bản mới thay vì dùng cache
  (GitHub Pages đặt `Cache-Control: max-age=600`). Version của `bank.js` bám theo **dữ liệu**
  (`questions` + `exams`, không tính `generatedAt`) nên chạy lại mà dữ liệu không đổi thì URL không đổi.
- Sau khi push: Pages build ~1–2 phút. Nếu vẫn thấy số câu cũ (do chính `index.html` còn trong cache ≤ 10 phút),
  nhấn `Ctrl+Shift+R` hoặc mở cửa sổ ẩn danh.
- Repo có `.nojekyll` để Pages bỏ bước build Jekyll (deploy nhanh, không phải xử lý file nặng như `.mht`, `.docx`, font).
- Kiểm tra bản đang chạy: dòng cuối khung **Ngân hàng câu hỏi** hiện `… bộ đề. Ngân hàng tạo lúc dd/mm/yyyy hh:mm`.

## 8. Kiểm thử

```powershell
node tools/selftest.js     # 143 assert: ngày tháng, chấm điểm, buildExam, SRS, thống kê, migrate, bộ đếm theo thiết bị, merge đối xứng + hội tụ, so sánh đồng bộ, bất biến bank, hàng đợi ôn tập (reviewQueue)
node tools/domtest.js      # 156 assert: chạy thật app.js trên DOM giả lập (dashboard, thi, chọn 2 đáp án, nộp bài, các view, chọn số câu/ngày ôn, đăng nhập + kéo/đẩy + so sánh/ghi đè Drive)
node --check assets/app.js; node --check assets/sync.js   # kiểm tra cú pháp
```

## 9. Ghi chú & giới hạn

- **Chương 6** chỉ có 21 câu (file gốc ít) — nên bổ sung đề nếu muốn luyện sâu chương này.
- **26 câu “chọn 2 đáp án”** được nhận diện theo **số marker đáp án đúng** trên phương án trong file gốc (không dựa vào chữ “TWO”), cho chọn nhiều và chấm theo tập hợp. Danh sách + đáp án đúng in trong `reports/bank-qa.md`.
- **6 câu có chữ “TWO/two” nhưng file gốc chỉ đánh dấu 1 đáp án** (vd: *“Which two of the additional test cases…”*, *“A student needs to score at least 50 points…”*) → giữ dạng chọn 1, ghi trong báo cáo QA để soát tay.
- **85 câu** không có lời giải trong file gốc → web hiện “Câu này chưa có lời giải”.
- **137 câu** chưa xác định được chương (không có “Refer N.x.x”, không khớp đề theo chương) → nhóm “Chưa rõ chương”.
- `localStorage` gắn với trình duyệt + đường dẫn file → **không tự đồng bộ giữa các máy**. Muốn học trên nhiều thiết bị: dùng **Đồng bộ Google Drive** (§5), hoặc xuất JSON định kỳ.
- Nếu mở bằng `file://` mà trình duyệt chặn localStorage (một số cấu hình), chạy qua local server:
  `npx serve .` hoặc `python -m http.server` rồi mở `http://localhost:...`.

## 10. Mẹo học

- Làm **đề gốc** theo đúng thứ tự đề thi thật để quen nhịp; sau đó dùng **thi thử chuẩn** để đo độ sẵn sàng.
- Mỗi ngày một vòng: **Ôn câu đến hạn → Luyện câu sai → 1 đề thi thử**.
- Ghi *nguyên nhân sai* trong sổ lỗi (vd: “nhầm điều kiện biên”, “bỏ sót chữ NOT”) — phần này giúp tăng điểm nhanh nhất.
#   S t u d y D e s k _ I S T Q B _ F o u n d a t i o n  
 