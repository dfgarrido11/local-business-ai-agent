// Buddi Local Business — 24h Reminder Cron
// Runs daily, checks Calendar for tomorrow's appointments, sends WhatsApp reminders
// GDPR: reads only from Google Calendar (business's own data), no PII stored

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

serve(async (req: Request) => {
  const authHeader = req.headers.get("Authorization");
  const cronSecret = Deno.env.get("CRON_SECRET");
  
  if (authHeader !== `Bearer ${cronSecret}`) {
    return new Response("Unauthorized", { status: 401 });
  }

  const twilioSid = Deno.env.get("TWILIO_ACCOUNT_SID") || "";
  const twilioToken = Deno.env.get("TWILIO_AUTH_TOKEN") || "";
  const twilioFrom = Deno.env.get("TWILIO_WHATSAPP_FROM") || "";
  const calendarId = Deno.env.get("DEMO_CALENDAR_ID") || "";
  const serviceAccountKey = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_KEY") || "";

  if (!calendarId || !serviceAccountKey) {
    return new Response(JSON.stringify({ message: "No calendar configured" }), {
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    // Get tomorrow's date
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowStr = tomorrow.toISOString().split("T")[0];

    const timeMin = `${tomorrowStr}T00:00:00+02:00`;
    const timeMax = `${tomorrowStr}T23:59:59+02:00`;

    // Get access token
    const key = JSON.parse(serviceAccountKey);
    const now = Math.floor(Date.now() / 1000);
    const header = btoa(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claim = btoa(JSON.stringify({
      iss: key.client_email,
      scope: "https://www.googleapis.com/auth/calendar.readonly",
      aud: "https://oauth2.googleapis.com/token",
      exp: now + 3600,
      iat: now,
    }));

    const pemContent = key.private_key
      .replace("-----BEGIN PRIVATE KEY-----", "")
      .replace("-----END PRIVATE KEY-----", "")
      .replace(/\n/g, "");
    const binaryKey = Uint8Array.from(atob(pemContent), (c) => c.charCodeAt(0));
    const cryptoKey = await crypto.subtle.importKey(
      "pkcs8", binaryKey,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false, ["sign"]
    );

    const encoder = new TextEncoder();
    const signatureInput = encoder.encode(`${header}.${claim}`);
    const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", cryptoKey, signatureInput);
    const jwt = `${header}.${claim}.${btoa(String.fromCharCode(...new Uint8Array(signature)))}`;

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`,
    });
    const { access_token } = await tokenRes.json();

    // Fetch tomorrow's events
    const eventsRes = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?` +
      `timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}` +
      `&singleEvents=true&orderBy=startTime`,
      { headers: { Authorization: `Bearer ${access_token}` } }
    );
    const eventsData = await eventsRes.json();
    const events = eventsData.items || [];

    let remindersSent = 0;

    for (const event of events) {
      // Extract phone from event description if present
      const phoneMatch = event.description?.match(/WhatsApp:\s*(\+\d+)/);
      if (phoneMatch && twilioSid && twilioToken) {
        const phone = phoneMatch[1];
        const startTime = new Date(event.start.dateTime).toLocaleTimeString("de-DE", {
          hour: "2-digit",
          minute: "2-digit",
        });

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
              To: `whatsapp:${phone}`,
              Body: `📅 Erinnerung: Morgen um ${startTime} Uhr haben Sie einen Termin bei uns.\n\n${event.summary}\n\nWir freuen uns auf Sie! 😊`,
            }),
          }
        );
        remindersSent++;
      }
    }

    return new Response(
      JSON.stringify({
        message: `Checked ${events.length} events for ${tomorrowStr}, sent ${remindersSent} reminders`,
      }),
      { headers: { "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Reminder cron error:", error);
    return new Response(
      JSON.stringify({ error: "Failed to process reminders" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
});
