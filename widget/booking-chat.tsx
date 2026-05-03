// Buddi Booking Chat Widget — Embeddable React component
// Drop this into any Next.js template to add AI booking

"use client";

import { useState, useRef, useEffect } from "react";

interface Message {
  role: "user" | "assistant";
  content: string;
}

interface BookingChatProps {
  businessId: string;
  apiUrl: string;
  primaryColor?: string;
  position?: "bottom-right" | "bottom-left";
  greeting?: string;
  language?: "de" | "en";
}

export default function BookingChat({
  businessId,
  apiUrl,
  primaryColor = "#7C3AED",
  position = "bottom-right",
  greeting,
  language = "de",
}: BookingChatProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  // Initialize conversation on first open
  useEffect(() => {
    if (isOpen && messages.length === 0) {
      initConversation();
    }
  }, [isOpen]);

  const initConversation = async () => {
    setIsLoading(true);
    try {
      const res = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ businessId, message: null, sessionId: null, history: [] }),
      });
      const data = await res.json();
      setSessionId(data.sessionId);
      setMessages([{ role: "assistant", content: data.reply }]);
    } catch {
      setMessages([{
        role: "assistant",
        content: language === "de"
          ? "Willkommen! Leider gibt es gerade ein technisches Problem. Bitte rufen Sie uns direkt an."
          : "Welcome! Unfortunately there's a technical issue. Please call us directly.",
      }]);
    }
    setIsLoading(false);
  };

  const sendMessage = async () => {
    if (!input.trim() || isLoading) return;

    const userMessage = input.trim();
    setInput("");
    const newMessages: Message[] = [...messages, { role: "user", content: userMessage }];
    setMessages(newMessages);
    setIsLoading(true);

    try {
      const res = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessId,
          message: userMessage,
          sessionId,
          history: newMessages,
        }),
      });
      const data = await res.json();
      setMessages([...newMessages, { role: "assistant", content: data.reply }]);
      if (data.sessionId) setSessionId(data.sessionId);
    } catch {
      setMessages([
        ...newMessages,
        {
          role: "assistant",
          content: language === "de"
            ? "Entschuldigung, es gab einen Fehler. Bitte versuchen Sie es erneut."
            : "Sorry, there was an error. Please try again.",
        },
      ]);
    }
    setIsLoading(false);
  };

  const positionClass = position === "bottom-right" ? "right-4" : "left-4";

  return (
    <>
      {/* Chat Toggle Button */}
      {!isOpen && (
        <button
          onClick={() => setIsOpen(true)}
          className={`fixed bottom-4 ${positionClass} z-50 w-14 h-14 rounded-full shadow-lg flex items-center justify-center transition-transform hover:scale-110`}
          style={{ backgroundColor: primaryColor }}
          aria-label={language === "de" ? "Termin buchen" : "Book appointment"}
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
        </button>
      )}

      {/* Chat Window */}
      {isOpen && (
        <div
          className={`fixed bottom-4 ${positionClass} z-50 w-[360px] max-w-[calc(100vw-2rem)] h-[500px] max-h-[calc(100vh-2rem)] bg-white rounded-2xl shadow-2xl flex flex-col overflow-hidden border border-gray-200`}
        >
          {/* Header */}
          <div
            className="px-4 py-3 flex items-center justify-between text-white"
            style={{ backgroundColor: primaryColor }}
          >
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 bg-white/20 rounded-full flex items-center justify-center text-sm">
                🤖
              </div>
              <div>
                <p className="font-semibold text-sm">
                  {language === "de" ? "KI-Buchungsassistent" : "AI Booking Assistant"}
                </p>
                <p className="text-xs opacity-80">
                  {language === "de" ? "Online — antwortet sofort" : "Online — replies instantly"}
                </p>
              </div>
            </div>
            <button
              onClick={() => setIsOpen(false)}
              className="text-white/80 hover:text-white transition-colors"
              aria-label="Close"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {messages.map((msg, i) => (
              <div
                key={i}
                className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[80%] px-3 py-2 rounded-2xl text-sm ${
                    msg.role === "user"
                      ? "bg-gray-100 text-gray-800 rounded-br-md"
                      : "text-white rounded-bl-md"
                  }`}
                  style={msg.role === "assistant" ? { backgroundColor: primaryColor } : {}}
                >
                  {msg.content}
                </div>
              </div>
            ))}
            {isLoading && (
              <div className="flex justify-start">
                <div
                  className="px-4 py-2 rounded-2xl rounded-bl-md text-white text-sm"
                  style={{ backgroundColor: primaryColor }}
                >
                  <span className="animate-pulse">...</span>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Input */}
          <div className="p-3 border-t border-gray-100">
            <div className="flex gap-2">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && sendMessage()}
                placeholder={
                  language === "de" ? "Nachricht eingeben..." : "Type a message..."
                }
                className="flex-1 px-3 py-2 border border-gray-200 rounded-full text-sm focus:outline-none focus:border-purple-400"
                disabled={isLoading}
              />
              <button
                onClick={sendMessage}
                disabled={isLoading || !input.trim()}
                className="w-9 h-9 rounded-full flex items-center justify-center text-white transition-opacity disabled:opacity-50"
                style={{ backgroundColor: primaryColor }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="22" y1="2" x2="11" y2="13" />
                  <polygon points="22 2 15 22 11 13 2 9 22 2" />
                </svg>
              </button>
            </div>
            <p className="text-center text-[10px] text-gray-400 mt-2">
              Partner von <a href="https://buddiapp.de" target="_blank" className="underline">Buddi</a> — Familienrabatte
            </p>
          </div>
        </div>
      )}
    </>
  );
}
