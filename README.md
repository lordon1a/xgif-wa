# GifAk — X (Twitter) GIF'lerini WhatsApp'a Aktar

X (Twitter) gönderi bağlantısını yapıştırıp içindeki GIF veya kısa videoyu doğrudan WhatsApp'a uygun biçimlerde indirmeye ve paylaşmaya yarayan web uygulaması.

## Özellikler

- **Çoklu kaynak çözümleyici (`/api/resolve`):** `api.fxtwitter.com` → `cdn.syndication.twimg.com` → `api.vxtwitter.com` yedekli zinciri ile GIF, kısa video ve alıntı gönderi medyalarını çıkarır.
- **WhatsApp GIF (Sessiz MP4, ≤6 sn):** Mobilde Web Share API (`navigator.share({ files })`) ile doğrudan paylaşım menüsünden WhatsApp'a aktarır; 6 saniyeden uzun klipleri otomatik 6 saniyeye kırpar.
- **Hareketli WhatsApp Çıkartması (`512×512 .webp`, `<500 KB`):** Tarayıcı içi `ffmpeg.wasm` ile tam 512×512 şeffaf veya 1:1 kırpılmış hareketli WebP üretir, 500 KB sınırının altında kalana kadar otomatik optimize eder.
- **Toplu Çıkartma Paketi (`.wastickers`):** Birden fazla X GIF'ini tek `.wastickers` arşivinde (`title.txt`, `author.txt`, `tray.png`, `1..N.webp`) toplar.
- **Gerçek `.gif` ve Orijinal `.mp4` İndir:** Palette-optimized `.gif` veya anında orijinal `.mp4` indirme.
- **URL Kısayolu:** Herhangi bir X linkinde `x.com` yerine bu sitenin alan adını yazarak doğrudan gönderiyi açma (`/kullanici/status/123456789`).

## Geliştirme

```bash
npm install
npm run dev
```

`http://localhost:3000` adresinde açılır.
