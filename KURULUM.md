# Usta Personal AI: kurulum

Uygulamanın üç şeye ihtiyacı var: bir veritabanı (Supabase, ücretsiz), bir yayın yeri
(Vercel, ücretsiz) ve en sonda OpenAI anahtarın.

## 1. Veritabanı (Supabase)

1. [supabase.com](https://supabase.com) üzerinde yeni bir proje aç. Başka bir uygulamanın projesini kullanma.
2. **SQL Editor**'ü aç, [`supabase/setup.sql`](supabase/setup.sql) dosyasının tamamını yapıştır, **Run**'a bas.
3. **Project Settings → API Keys** sayfasından şu üç değeri al: proje URL'si, _publishable_ anahtar, _secret_ anahtar.
4. **Authentication → Sign In / Providers** altında yeni kullanıcı kaydını (_Allow new users to sign up_) kapat.

## 2. Yayınlama (Vercel)

1. Kod bu GitHub deposunda; hiçbir anahtarı depoya ekleme.
2. [vercel.com](https://vercel.com) → **Add New → Project** ile depoyu seç.
3. **Environment Variables** bölümüne ekle:

| Ad                          | Değer                                    |
| --------------------------- | ---------------------------------------- |
| `SUPABASE_URL`              | Supabase proje URL'si                    |
| `SUPABASE_PUBLISHABLE_KEY`  | publishable anahtar                      |
| `SUPABASE_SERVICE_ROLE_KEY` | secret anahtar (gizli)                   |
| `OWNER_EMAIL`               | uygulamaya girecek tek e-posta           |
| `OPENAI_API_KEY`            | OpenAI secret key (sonradan eklenebilir) |

4. **Deploy**'a bas ve çıkan adresi kopyala.
5. Supabase → **Authentication → URL Configuration**: _Site URL_ alanına bu adresi, _Redirect URLs_ alanına
   `https://ADRESIN/reset-password` yaz.

## 3. İlk giriş

1. Siteyi aç, **Set up your account**'a bas ve `OWNER_EMAIL` adresini yaz.
2. Gelen e-postadaki bağlantıdan şifreni belirle. Başka hiç kimse hesap açamaz.
3. iPhone'da Safari → **Paylaş → Ana Ekrana Ekle** ile uygulama gibi kullanabilirsin.

## 4. OpenAI anahtarı (en son)

1. [platform.openai.com/api-keys](https://platform.openai.com/api-keys) üzerinden bir secret key oluştur. Hesapta bakiye olmalı.
2. Vercel → **Settings → Environment Variables** → `OPENAI_API_KEY`, ardından **Redeploy**.
3. Uygulamada **Settings → OpenAI connection** "Saved securely" göstermeli.

Anahtarı koda, GitHub'a veya sohbete yazma. Adının başına `VITE_` ekleme; yoksa tarayıcıya sızar.

## Bilgisayarda çalıştırma

`.env.example` dosyasını `.env` olarak kopyala ve doldur, sonra:

```sh
bun install
bun run dev
```

## Bilinen sınır

Vercel tek istekte en fazla 4,5 MB kabul eder; yaklaşık 3 MB'tan büyük PDF'ler gönderilemez. Fotoğraflar
tarayıcıda küçültüldüğü için genelde etkilenmez.
