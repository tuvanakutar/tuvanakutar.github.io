# tuvanakutar.com

Tuvana'nın kişisel sitesi ve kendi içerik paneli. Her şey GitHub'da çalışıyor: başka bir servis, ücretli paket ya da hesap yok.

- **web/**: Site (Astro). GitHub Pages'te ücretsiz yayınlanır.
- **web/public/admin/**: Panel, **tuvanakutar.com/admin** adresinde.
- **web/src/content/**: Bütün içerik (ayarlar, metinler, yazılar, portfolyo, shop). Panel bu dosyaları düzenler.
- **web/public/uploads/**: Panelden yüklediğin fotoğraflar.
- **.github/workflows/**: Siteyi otomatik yayınlayan GitHub ayarları.

Panelde **YAYINLA**'ya bastığında değişiklikler GitHub'a kaydedilir. Site 1–2 dakika içinde kendini günceller. Her sabah Instagram gönderileri için de kendiliğinden yenilenir.

---

## 1. Siteyi GitHub'a koy

1. GitHub'da yeni bir **public** depo oluştur, adı `tuvana-site`. GitHub Pages ücretsiz hesapta public depoda çalışır. Kod görünür olur, panel anahtarın görünmez.
2. Bu klasördeki her şeyi depoya yükle (`.github` klasörü de dahil).
3. Depoda **Settings → Pages → Build and deployment → Source: GitHub Actions** seç.
4. **Actions** sekmesi → "Build and publish tuvanakutar.com" → **Run workflow**.
   Site önce `KULLANICIADIN.github.io/tuvana-site` adresinde açılır.

## 2. tuvanakutar.com'u bağla (alan adı Wix'te)

1. GitHub deposunda **Settings → Pages → Custom domain** → `tuvanakutar.com` yaz → **Save**.
2. Wix hesabında **Domains** → tuvanakutar.com'un yanındaki menü → **Manage DNS Records**:
   - **A (Host)** kayıtları: `@` için şu dördünü ekle, sonra eski A kayıtlarını sil:
     `185.199.108.153` · `185.199.109.153` · `185.199.110.153` · `185.199.111.153`
   - **CNAME** kaydı: `www` → `KULLANICIADIN.github.io`
3. Birkaç saat ile 48 saat arasında site tuvanakutar.com'da açılır. GitHub Pages ayarında "DNS check successful" görünce **Enforce HTTPS** kutusunu işaretle.

Alan adı Wix'te kalır, sadece yıllık yenilemesini orada ödersin. Wix Premium paketine gerek yok.

## 3. Panele giriş

1. GitHub → profil fotoğrafın → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**
   - Repository access: **Only select repositories** → `tuvana-site`
   - Permissions → Repository → **Contents: Read and write**
   - Süre olarak en uzun seçeneği seç. Bitince yenisini alıp panele tekrar girersin.
2. **tuvanakutar.com/admin** aç → kullanıcı adın, depo adı ve bu anahtarla giriş yap.

Anahtar sadece kendi tarayıcında saklanır. Başka bir bilgisayarda panele girersen anahtarı orada da bir kez yapıştırırsın.

### Panelde neler var?

| Sekme | Ne yaparsın |
| --- | --- |
| **Hakkımda** | Kimlik formu, iki polaroid fotoğrafı ve altyazıları, Currently kartı, sosyal medya, e-posta, footer |
| **Metinler** | Sitedeki bütün başlıklar, menü yazıları, butonlar ve etiketler |
| **Bölümler** | Her bölümü açıp kapatırsın. Kapanan bölüm menüden de kalkar, kalanlar boşluk bırakmadan yerleşir. |
| **Journal** | Yazı ekle, düzenle, sil. Kapak fotoğrafı, yazının içine fotoğraf, kalın/italik/başlık/alıntı/link, canlı önizleme |
| **Portfolyo** | İş ekle, sırala, düzenle: fotoğraf, Style, Sample #, Date, kalem notu, link |
| **Shop the post** | Fotoğraf yükle, ürünleri ekle (marka, ad, fiyat, link). Etiketleri fotoğrafın üstüne tıklayarak yerleştirirsin. |
| **Instagram** | Instagram'a ulaşılamazsa gösterilecek yedek 6 fotoğraf |

Fotoğraflar yüklenirken otomatik küçültülür (en fazla 1800px), site hızlı kalır.

## 4. Instagram akışı (isteğe bağlı, kendi widget'ımız)

Site, Instagram'ın kendi API'sinden son 6 gönderini her gün kendisi çeker ve polaroidlerde gösterir (`web/scripts/instagram.mjs`). Bunun için bir kez Instagram erişim anahtarı alman gerekir:

1. Instagram hesabını **Creator** ya da **Business** hesaba çevir (Instagram ayarları, ücretsiz).
2. developers.facebook.com'da bir uygulama oluştur → **Instagram** ürününü ekle → "API setup with Instagram login" bölümünde kendi Instagram hesabını ekleyip **access token** üret. Meta bu ekranları ara sıra değiştiriyor; adımlar biraz farklı görünebilir.
3. Depoda **Settings → Secrets and variables → Actions → Secrets → New repository secret**: adı `INSTAGRAM_TOKEN`, değeri bu anahtar.

Anahtar 60 gün geçerli. Otomatik yenilensin istersen:

4. 3. adımdaki gibi bir **fine-grained token** daha al. Bu sefer izin olarak **Secrets: Read and write** seç. Bunu da `GH_SECRETS_TOKEN` adıyla secret olarak ekle. "Keep the Instagram key fresh" işlemi her pazartesi anahtarı yeniler.

Anahtar yoksa ya da Instagram'a ulaşılamazsa site paneldeki yedek fotoğrafları gösterir. Site bu yüzden hiç bozulmaz.

## İletişim formu

Form dışarıdan bir servis kullanmaz. Ziyaretçi **SEND**'e bastığında kendi e-posta uygulaması, mesaj senin adresine yazılmış olarak açılır. Adresini panelde **Hakkımda → E-posta**'ya yazman yeterli.

## Bilgisayarında denemek (isteğe bağlı)
Node.js 20+ gerekir.
```
cd web && npm install && npm run dev    # localhost:4321, panel: localhost:4321/admin
```
