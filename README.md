# GifAk Sticker — X (Twitter) GIF'lerini WhatsApp Sticker'a Çevir

X (Twitter) gönderi bağlantısını yapıştırıp içindeki GIF, kısa video veya fotoğrafı otomatik olarak **512×512 WhatsApp sticker (`.webp`, <500 KB / <100 KB)** biçimine dönüştüren web uygulaması.

## Özellikler

- **Otomatik 512×512 Sticker Üretimi:** Link yapıştırıldığı anda tarayıcı içi `ffmpeg.wasm` (hareketli) veya Canvas (fotoğraf) ile tam 512×512 şeffaf `.webp` üretir; hareketli sticker'larda 500 KB, sabit sticker'larda 100 KB sınırının altına otomatik sıkıştırır.
- **Canlı Sticker Ayarları:** `1:1 Kare Kırp` / `Sığdır (Şeffaf)`, `Yuvarlatılmış` / `Köşeli` köşe maskesi ve süre (`≤6 sn`, `4 sn`, `2.5 sn`) seçenekleriyle anında WhatsApp sohbet önizlemesi.
- **Ek Uygulamasız WhatsApp Web Akışı:** İndirilen `.webp` dosyasını WhatsApp Web → Emoji → **Çıkartmalar → + Oluştur** ile doğrudan sohbete atıp Favorilere ekleyebilirsin (telefona otomatik senkronize olur).
- **WhatsApp Bot Desteği (Opsiyonel):** `NEXT_PUBLIC_WA_BOT_NUMBER` tanımlanırsa mobilde doğrudan WhatsApp bot sohbetini X linkiyle açan buton aktif olur.
- **Toplu Paket (`.wastickers`) & Yedek Biçimler:** İsteğe bağlı `.wastickers` paketleyici, `.gif` ve kaynak `.mp4`/`.jpg` indirme.
- **URL Kısayolu:** Herhangi bir X linkinde `x.com` yerine bu sitenin alan adını yazarak doğrudan açma (`/kullanici/status/123456789`).

## Geliştirme

```bash
npm install
npm run dev
```
