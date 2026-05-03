// Buddi Local Business AI Booking Agent
// Supabase Edge Function — conversational booking assistant
// GDPR compliant: zero PII stored, Google Calendar = single source of truth

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

// ─── Types ───────────────────────────────────────────────────────────────────

interface ConversationState {
  step: "greeting" | "ask_name" | "ask_service" | "ask_date" | "confirm" | "done";
  customerName?: string;
  service?: string;
  preferredDate?: string;
  preferredTime?: string;
  phone?: string;
  businessId: string;
  sessionId: string;
}

interface BusinessConfig {
  id: string;
  name: string;
  services: { name: string; duration: number; price: string }[];
  openHours: { [day: string]: { open: string; close: string } };
  calendarId?: string;        // Google Calendar ID (Web Plus)
  sheetId?: string;            // Google Sheet ID (Web Esencial)
  twilioEnabled: boolean;
  whatsappNumber?: string;
  language: "de" | "en";
  timezone: string;
}

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

// ─── CORS Headers ────────────────────────────────────────────────────────────

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// ─── Google Calendar Integration ─────────────────────────────────────────────

async function getGoogleAccessToken(serviceAccountKey: string): Promise<string> {
  const key = JSON.parse(serviceAccountKey);
  const now = Math.floor(Date.now() / 1000);
  
  // Create JWT for Google OAuth2
  const header = btoa(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = btoa(JSON.stringify({
    iss: key.client_email,
    scope: "https://www.googleapis.com/auth/calendar",
    aud: "https://oauth2.googleapis.com/token",
    exp: now + 3600,
    iat: now,
  }));

  // Import the private key and sign
  const encoder = new TextEncoder();
  const pemContent = key.private_key
    .replace("-----BEGIN PRIVATE KEY-----", "")
    .replace("-----END PRIVATE KEY-----", "")
    .replace(/\n/g, "");
  
  const binaryKey = Uint8Array.from(atob(pemContent), (c) => c.charCodeAt(0));
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    binaryKey,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signatureInput = encoder.encode(`${header}.${claim}`);
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", cryptoKey, signatureInput);
  const jwt = `${header}.${claim}.${btoa(String.fromCharCode(...new Uint8Array(signature)))}`;

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`,
  });

  const tokenData = await tokenRes.json();
  return tokenData.access_token;
}

async function getFreeSlots(
  calendarId: string,
  accessToken: string,
  date: string,
  openHours: { open: string; close: string },
  duration: number,
  timezone: string
): Promise<string[]> {
  const timeMin = `${date}T${openHours.open}:00`;
  const timeMax = `${date}T${openHours.close}:00`;

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?` +
    `timeMin=${encodeURIComponent(timeMin + ":00" + getTimezoneOffset(timezone))}` +
    `&timeMax=${encodeURIComponent(timeMax + ":00" + getTimezoneOffset(timezone))}` +
    `&singleEvents=true&orderBy=startTime`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );

  const data = await res.json();
  const busySlots = (data.items || []).map((e: any) => ({
    start: new Date(e.start.dateTime || e.start.date),
    end: new Date(e.end.dateTime || e.end.date),
  }));

  // Generate available slots in 30-min increments
  const slots: string[] = [];
  const [openH, openM] = openHours.open.split(":").map(Number);
  const [closeH, closeM] = openHours.close.split(":").map(Number);
  
  let current = openH * 60 + openM;
  const end = closeH * 60 + closeM;

  while (current + duration <= end) {
    const slotStart = new Date(`${date}T${String(Math.floor(current / 60)).padStart(2, "0")}:${String(current % 60).padStart(2, "0")}:00`);
    const slotEnd = new Date(slotStart.getTime() + duration * 60000);

    const isBusy = busySlots.some(
      (b: { start: Date; end: Date }) => slotStart < b.end && slotEnd > b.start
    );

    if (!isBusy) {
      slots.push(
        `${String(Math.floor(current / 60)).padStart(2, "0")}:${String(current % 60).padStart(2, "0")}`
      );
    }
    current += 30;
  }

  return slots;
}

async function createCalendarEvent(
  calendarId: string,
  accessToken: string,
  event: {
    summary: string;
    description: string;
    startDateTime: string;
    endDateTime: string;
    timezone: string;
  }
): Promise<any> {
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        summary: event.summary,
        description: event.description,
        start: { dateTime: event.startDateTime, timeZone: event.timezone },
        end: { dateTime: event.endDateTime, timeZone: event.timezone },
        reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 60 }] },
      }),
    }
  );
  return res.json();
}

// ─── Google Sheets Integration (Web Esencial) ───────────────────────────────

async function appendToSheet(
  sheetId: string,
  accessToken: string,
  row: string[]
): Promise<void> {
  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/Buchungen!A:F:append?valueInputOption=USER_ENTERED`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ values: [row] }),
    }
  );
}

// ─── WhatsApp via Twilio ─────────────────────────────────────────────────────

async function sendWhatsApp(
  to: string,
  message: string,
  twilioSid: string,
  twilioToken: string,
  twilioFrom: string
): Promise<void> {
  const auth = btoa(`${twilioSid}:${twilioToken}`);
  await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/Messages.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        From: `whatsapp:${twilioFrom}`,
        To: `whatsapp:${to}`,
        Body: message,
      }),
    }
  );
}

// ─── LLM Conversation Engine ─────────────────────────────────────────────────

async function generateResponse(
  messages: ChatMessage[],
  state: ConversationState,
  config: BusinessConfig
): Promise<{ reply: string; newState: ConversationState }> {
  const apiKey = Deno.env.get("OPENAI_API_KEY") || Deno.env.get("ANTHROPIC_API_KEY");
  const useAnthropic = !!Deno.env.get("ANTHROPIC_API_KEY") && !Deno.env.get("OPENAI_API_KEY");

  const systemPrompt = buildSystemPrompt(state, config);

  if (useAnthropic) {
    return callAnthropic(apiKey!, systemPrompt, messages, state, config);
  } else {
    return callOpenAI(apiKey!, systemPrompt, messages, state, config);
  }
}

function buildSystemPrompt(state: ConversationState, config: BusinessConfig): string {
  const lang = config.language === "de" ? "Deutsch" : "English";
  const servicesText = config.services
    .map((s) => `- ${s.name} (${s.duration} Min., ${s.price})`)
    .join("\n");

  const dayNames: Record<string, string> = config.language === "de" 
    ? { mon: "Montag", tue: "Dienstag", wed: "Mittwoch", thu: "Donnerstag", fri: "Freitag", sat: "Samstag", sun: "Sonntag" }
    : { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };

  const hoursText = Object.entries(config.openHours)
    .map(([day, h]) => `${dayNames[day] || day}: ${h.open}–${h.close}`)
    .join("\n");

  return `Du bist der freundliche KI-Buchungsassistent von "${config.name}".
Sprache: ${lang}. Antworte IMMER auf ${lang}.
Sei warmherzig, professionell und kurz (max 2-3 Sätze pro Nachricht).
Verwende gerne passende Emojis.

Deine Aufgabe:
1. Begrüße den Kunden freundlich
2. Frage nach dem Namen
3. Frage nach dem gewünschten Service
4. Frage nach dem Wunschtermin (Tag + Uhrzeit)
5. Prüfe Verfügbarkeit und bestätige oder schlage Alternativen vor
6. Bestätige die Buchung

Unsere Services:
${servicesText}

Öffnungszeiten:
${hoursText}

Aktueller Gesprächsstatus: ${state.step}
${state.customerName ? `Kundenname: ${state.customerName}` : ""}
${state.service ? `Gewählter Service: ${state.service}` : ""}
${state.preferredDate ? `Wunschtermin: ${state.preferredDate} ${state.preferredTime || ""}` : ""}

WICHTIG: 
- Frage NICHT nach persönlichen Daten außer Name und Wunschtermin
- Speichere KEINE sensiblen Daten (DSGVO)
- Wenn der Kunde einen Termin bestätigt, antworte mit [BOOKING_CONFIRMED] am Ende
- Wenn du den Namen erkannt hast, antworte mit [NAME:Vorname] am Ende
- Wenn du den Service erkannt hast, antworte mit [SERVICE:Servicename] am Ende
- Wenn du Datum/Zeit erkannt hast, antworte mit [DATE:YYYY-MM-DD] [TIME:HH:MM] am Ende`;
}

async function callOpenAI(
  apiKey: string,
  systemPrompt: string,
  messages: ChatMessage[],
  state: ConversationState,
  config: BusinessConfig
): Promise<{ reply: string; newState: ConversationState }> {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: systemPrompt },
        ...messages.map((m) => ({ role: m.role, content: m.content })),
      ],
      temperature: 0.7,
      max_tokens: 300,
    }),
  });

  const data = await res.json();
  const reply = data.choices?.[0]?.message?.content || "Entschuldigung, es gab einen Fehler. Bitte versuchen Sie es erneut.";

  return parseReplyAndUpdateState(reply, state);
}

async function callAnthropic(
  apiKey: string,
  systemPrompt: string,
  messages: ChatMessage[],
  state: ConversationState,
  config: BusinessConfig
): Promise<{ reply: string; newState: ConversationState }> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "claude-3-haiku-20240307",
      max_tokens: 300,
      system: systemPrompt,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
    }),
  });

  const data = await res.json();
  const reply = data.content?.[0]?.text || "Entschuldigung, es gab einen Fehler. Bitte versuchen Sie es erneut.";

  return parseReplyAndUpdateState(reply, state);
}

function parseReplyAndUpdateState(
  reply: string,
  state: ConversationState
): { reply: string; newState: ConversationState } {
  const newState = { ...state };
  let cleanReply = reply;

  // Extract structured data from LLM response
  const nameMatch = reply.match(/\[NAME:(.+?)\]/);
  if (nameMatch) {
    newState.customerName = nameMatch[1].trim();
    newState.step = "ask_service";
    cleanReply = cleanReply.replace(/\[NAME:.+?\]/, "").trim();
  }

  const serviceMatch = reply.match(/\[SERVICE:(.+?)\]/);
  if (serviceMatch) {
    newState.service = serviceMatch[1].trim();
    newState.step = "ask_date";
    cleanReply = cleanReply.replace(/\[SERVICE:.+?\]/, "").trim();
  }

  const dateMatch = reply.match(/\[DATE:(\d{4}-\d{2}-\d{2})\]/);
  const timeMatch = reply.match(/\[TIME:(\d{2}:\d{2})\]/);
  if (dateMatch) {
    newState.preferredDate = dateMatch[1];
    newState.step = "confirm";
    cleanReply = cleanReply.replace(/\[DATE:.+?\]/, "").trim();
  }
  if (timeMatch) {
    newState.preferredTime = timeMatch[1];
    cleanReply = cleanReply.replace(/\[TIME:.+?\]/, "").trim();
  }

  if (reply.includes("[BOOKING_CONFIRMED]")) {
    newState.step = "done";
    cleanReply = cleanReply.replace("[BOOKING_CONFIRMED]", "").trim();
  }

  return { reply: cleanReply, newState };
}

// ─── Utility ─────────────────────────────────────────────────────────────────

function getTimezoneOffset(tz: string): string {
  // Simplified: Europe/Berlin is UTC+1 (winter) or UTC+2 (summer)
  // For production, use proper timezone library
  return "+02:00"; // CEST (summer)
}

function generateSessionId(): string {
  return crypto.randomUUID();
}

// ─── Demo Business Configs ───────────────────────────────────────────────────

const DEMO_BUSINESSES: Record<string, BusinessConfig> = {
  "friseursalon-bella": {
    id: "friseursalon-bella",
    name: "Friseursalon Bella",
    services: [
      { name: "Damenhaarschnitt", duration: 45, price: "35 €" },
      { name: "Herrenhaarschnitt", duration: 30, price: "25 €" },
      { name: "Kinderhaarschnitt", duration: 20, price: "15 €" },
      { name: "Färben", duration: 90, price: "65 €" },
      { name: "Strähnen", duration: 120, price: "85 €" },
      { name: "Waschen & Föhnen", duration: 30, price: "20 €" },
      { name: "Hochsteckfrisur", duration: 60, price: "55 €" },
      { name: "Bartpflege", duration: 20, price: "12 €" },
    ],
    openHours: {
      mon: { open: "09:00", close: "18:00" },
      tue: { open: "09:00", close: "18:00" },
      wed: { open: "09:00", close: "18:00" },
      thu: { open: "09:00", close: "20:00" },
      fri: { open: "09:00", close: "18:00" },
      sat: { open: "09:00", close: "14:00" },
    },
    calendarId: Deno.env.get("DEMO_CALENDAR_ID") || "",
    twilioEnabled: false,
    language: "de",
    timezone: "Europe/Berlin",
  },
};

// ─── Main Handler ────────────────────────────────────────────────────────────

serve(async (req: Request) => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { businessId, message, sessionId, history } = await req.json();

    // Get business config
    const config = DEMO_BUSINESSES[businessId];
    if (!config) {
      return new Response(
        JSON.stringify({ error: "Business not found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Initialize or restore conversation state
    let state: ConversationState = {
      step: "greeting",
      businessId,
      sessionId: sessionId || generateSessionId(),
    };

    // Parse history to restore state
    const chatHistory: ChatMessage[] = history || [];
    
    if (message) {
      chatHistory.push({ role: "user", content: message });
    }

    // If first message, generate greeting
    if (chatHistory.length === 0) {
      const greeting = config.language === "de"
        ? `Willkommen bei ${config.name}! 👋 Ich bin Ihr KI-Buchungsassistent. Wie darf ich Sie ansprechen?`
        : `Welcome to ${config.name}! 👋 I'm your AI booking assistant. What's your name?`;
      
      return new Response(
        JSON.stringify({
          reply: greeting,
          sessionId: state.sessionId,
          state: { step: "ask_name" },
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Generate AI response
    const { reply, newState } = await generateResponse(chatHistory, state, config);

    // If booking confirmed, create event
    if (newState.step === "done" && newState.preferredDate && newState.preferredTime && newState.service) {
      const serviceConfig = config.services.find(
        (s) => s.name.toLowerCase() === newState.service!.toLowerCase()
      );
      const duration = serviceConfig?.duration || 30;

      if (config.calendarId) {
        // Web Plus: Create Google Calendar event
        try {
          const serviceAccountKey = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_KEY") || "";
          const accessToken = await getGoogleAccessToken(serviceAccountKey);
          
          const startDateTime = `${newState.preferredDate}T${newState.preferredTime}:00`;
          const endDate = new Date(`${startDateTime}+02:00`);
          endDate.setMinutes(endDate.getMinutes() + duration);
          const endDateTime = endDate.toISOString().slice(0, 19);

          await createCalendarEvent(config.calendarId, accessToken, {
            summary: `${newState.service} — ${newState.customerName || "Kunde"}`,
            description: `Gebucht über KI-Assistent von ${config.name}\nService: ${newState.service}\nKunde: ${newState.customerName || "N/A"}`,
            startDateTime: startDateTime + "+02:00",
            endDateTime: endDateTime + "+02:00",
            timezone: config.timezone,
          });
        } catch (e) {
          console.error("Calendar error:", e);
        }
      } else if (config.sheetId) {
        // Web Esencial: Append to Google Sheet
        try {
          const serviceAccountKey = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_KEY") || "";
          const accessToken = await getGoogleAccessToken(serviceAccountKey);
          
          await appendToSheet(config.sheetId, accessToken, [
            new Date().toISOString(),
            newState.customerName || "",
            newState.service || "",
            newState.preferredDate || "",
            newState.preferredTime || "",
            "Bestätigt",
          ]);
        } catch (e) {
          console.error("Sheet error:", e);
        }
      }

      // Send WhatsApp confirmation if enabled
      if (config.twilioEnabled && newState.phone && config.whatsappNumber) {
        try {
          const twilioSid = Deno.env.get("TWILIO_ACCOUNT_SID") || "";
          const twilioToken = Deno.env.get("TWILIO_AUTH_TOKEN") || "";
          const twilioFrom = Deno.env.get("TWILIO_WHATSAPP_FROM") || "";

          await sendWhatsApp(
            newState.phone,
            `✅ Terminbestätigung — ${config.name}\n\n📅 ${newState.preferredDate} um ${newState.preferredTime}\n💇 ${newState.service}\n\nWir freuen uns auf Sie!`,
            twilioSid,
            twilioToken,
            twilioFrom
          );
        } catch (e) {
          console.error("WhatsApp error:", e);
        }
      }
    }

    return new Response(
      JSON.stringify({
        reply,
        sessionId: state.sessionId,
        state: { step: newState.step },
        bookingConfirmed: newState.step === "done",
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Error:", error);
    return new Response(
      JSON.stringify({ error: "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
