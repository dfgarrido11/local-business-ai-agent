# 🤖 Local Business AI Booking Agent

**KI-Buchungsassistent für lokale Unternehmen** — powered by [Buddi](https://buddiapp.de)

Ein konversationeller KI-Agent, der Termine für lokale Unternehmen (Friseure, Restaurants, Wellness-Studios) automatisch bucht. Läuft als Supabase Edge Function, schreibt direkt in den Google Calendar des Geschäfts.

---

## Features

- **Konversationelle Buchung** auf Deutsch (nativ, nicht übersetzt)
- **Google Calendar Integration** (Web Plus) — prüft freie Slots, erstellt Events
- **Google Sheets Fallback** (Web Esencial) — für Geschäfte ohne Calendar
- **WhatsApp-Bestätigung** via Twilio (optional)
- **24h-Erinnerung** als Cron-Job
- **DSGVO-konform** — kein PII gespeichert, Calendar = Single Source of Truth
- **Embeddable Widget** — React-Komponente für jede Next.js-Website
- **Dual LLM Support** — GPT-4o-mini oder Claude Haiku (kostenoptimiert)

---

## Architektur

```
┌─────────────────────┐     ┌──────────────────────┐
│   Website (Next.js) │────▶│  Supabase Edge Func  │
│   + Chat Widget     │◀────│  /booking-agent      │
└─────────────────────┘     └──────┬───────────────┘
                                   │
                    ┌──────────────┼──────────────┐
                    ▼              ▼              ▼
             ┌───────────┐ ┌───────────┐ ┌───────────┐
             │  Google   │ │  OpenAI / │ │  Twilio   │
             │ Calendar  │ │ Anthropic │ │ WhatsApp  │
             └───────────┘ └───────────┘ └───────────┘
```

---

## Setup (Schritt für Schritt)

### 1. Voraussetzungen

- [Supabase CLI](https://supabase.com/docs/guides/cli) installiert
- [Deno](https://deno.land/) installiert
- Google Cloud Projekt mit Calendar API aktiviert
- (Optional) Twilio-Account für WhatsApp

### 2. Repo klonen

```bash
git clone https://github.com/dfgarrido11/local-business-ai-agent.git
cd local-business-ai-agent
```

### 3. Supabase-Projekt verknüpfen

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
```

### 4. Secrets setzen

```bash
# LLM (wähle eins)
supabase secrets set OPENAI_API_KEY=sk-...
# ODER
supabase secrets set ANTHROPIC_API_KEY=sk-ant-...

# Google Calendar
supabase secrets set GOOGLE_SERVICE_ACCOUNT_KEY='{"type":"service_account",...}'
supabase secrets set DEMO_CALENDAR_ID=your-calendar@group.calendar.google.com

# WhatsApp (optional)
supabase secrets set TWILIO_ACCOUNT_SID=AC...
supabase secrets set TWILIO_AUTH_TOKEN=...
supabase secrets set TWILIO_WHATSAPP_FROM=+14155238886

# Cron-Schutz
supabase secrets set CRON_SECRET=your-random-secret
```

### 5. Edge Functions deployen

```bash
supabase functions deploy booking-agent
supabase functions deploy reminder-cron
```

### 6. Cron-Job einrichten

In Supabase Dashboard → Database → Extensions → `pg_cron` aktivieren, dann:

```sql
SELECT cron.schedule(
  'daily-reminders',
  '0 10 * * *',  -- Jeden Tag um 10:00 Uhr
  $$
  SELECT net.http_post(
    url := 'https://YOUR_PROJECT.supabase.co/functions/v1/reminder-cron',
    headers := '{"Authorization": "Bearer YOUR_CRON_SECRET"}'::jsonb
  );
  $$
);
```

### 7. Widget in Website einbinden

```tsx
import BookingChat from "@/components/BookingChat";

export default function Page() {
  return (
    <main>
      {/* Dein Seiteninhalt */}
      <BookingChat
        businessId="friseursalon-bella"
        apiUrl="https://YOUR_PROJECT.supabase.co/functions/v1/booking-agent"
        primaryColor="#7C3AED"
        language="de"
      />
    </main>
  );
}
```

---

## Google Calendar einrichten

1. Gehe zu [Google Cloud Console](https://console.cloud.google.com/)
2. Erstelle ein Projekt oder wähle ein bestehendes
3. Aktiviere die **Google Calendar API**
4. Erstelle einen **Service Account** unter IAM & Admin
5. Lade den JSON-Key herunter
6. Teile den Google Calendar mit der Service-Account-E-Mail (Schreibzugriff)
7. Setze den JSON-Key als `GOOGLE_SERVICE_ACCOUNT_KEY` Secret

---

## Produkte

| Produkt | Preis | Calendar | WhatsApp | Hosting |
|---------|-------|----------|----------|---------|
| **Web Esencial** | 149 € einmalig | Google Sheet | — | 19 €/Monat |
| **Web Plus** | 299 € einmalig | Google Calendar | ✅ Twilio | 19 €/Monat |

---

## Kosten pro Gespräch (geschätzt)

| Komponente | Kosten |
|------------|--------|
| GPT-4o-mini (3 Nachrichten) | ~0,002 € |
| Claude Haiku (3 Nachrichten) | ~0,001 € |
| Twilio WhatsApp | ~0,05 € |
| **Gesamt pro Buchung** | **< 0,06 €** |

---

## Lizenz

MIT — Frei nutzbar für kommerzielle Zwecke.

---

## Credits

Entwickelt von [Daniel Garrido](https://buddiapp.de) mit Unterstützung von Manus AI.

**Partner von Buddi — Familienrabatte für lokale Unternehmen.**
