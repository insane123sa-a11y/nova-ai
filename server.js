<<<<<<< HEAD

require("dotenv").config();

const express = require("express");
const cors = require("cors");
const { createClient } = require("@supabase/supabase-js");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: "12mb" }));
app.use(express.static(__dirname));

const supabaseUrl = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !anonKey || !serviceKey || !process.env.GEMINI_API_KEY) {
  throw new Error("Missing environment variables in .env");
}

const admin = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false }
});


console.log("SUPABASE URL loaded:", !!process.env.SUPABASE_URL);
console.log("SERVICE ROLE KEY loaded:", !!serviceKey);

if (serviceKey) {
  try {
    const payload = JSON.parse(
      Buffer.from(serviceKey.split(".")[1], "base64url").toString()
    );
    console.log("SUPABASE KEY ROLE:", payload.role);
  } catch {
    console.log("SUPABASE KEY FORMAT: Invalid or not a JWT");
  }
}
const authClient = createClient(supabaseUrl, anonKey, {
  auth: { persistSession: false }
});

function getToken(req) {
  const h = req.headers.authorization || "";
  return h.startsWith("Bearer ") ? h.slice(7) : null;
}

async function optionalAuth(req, res, next) {
  req.user = null;
  const token = getToken(req);

  if (!token) return next();

  try {
    const { data, error } = await authClient.auth.getUser(token);
    if (error || !data.user) {
      return res.status(401).json({ error: "Session expired. Login again." });
    }
    req.user = data.user;
    next();
  } catch {
    res.status(401).json({ error: "Authentication failed." });
  }
}

function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: "Please login first." });
  }
  next();
}

// REGISTER
app.post("/api/register", async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    if (!email || password.length < 8) {
      return res.status(400).json({
        error: "Enter a valid email and password of at least 8 characters."
      });
    }

    const { data, error } = await authClient.auth.signUp({
      email,
      password
    });

    if (error) throw error;

    if (!data.session) {
      return res.status(400).json({
        error: "Account created but no session returned. Check Supabase email confirmation settings."
      });
    }

    res.json({
      token: data.session.access_token,
      user: {
        id: data.user.id,
        email: data.user.email
      }
    });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// LOGIN
app.post("/api/login", async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    if (!email || !password) {
      return res.status(400).json({ error: "Enter email and password." });
    }

    const { data, error } =
      await authClient.auth.signInWithPassword({ email, password });

    if (error) throw error;

    res.json({
      token: data.session.access_token,
      user: {
        id: data.user.id,
        email: data.user.email
      }
    });
  } catch (e) {
    res.status(401).json({ error: e.message });
  }
});

// AUTH CHECK
app.get("/api/me", optionalAuth, requireAuth, (req, res) => {
  res.json({
    user: {
      id: req.user.id,
      email: req.user.email
    }
  });
});

// LOAD CHATS
app.get("/api/chats", optionalAuth, requireAuth, async (req, res) => {
  try {
    const { data, error } = await admin
      .from("chats")
      .select("*")
      .eq("user_id", req.user.id)
      .order("created_at", { ascending: false });

    if (error) throw error;
    res.json({ chats: data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// CREATE CHAT
app.post("/api/chats", optionalAuth, requireAuth, async (req, res) => {
  try {
    const title = String(req.body.title || "New chat").slice(0, 100);

    const { data, error } = await admin
      .from("chats")
      .insert({ user_id: req.user.id, title })
      .select()
      .single();

    if (error) throw error;
    res.json({ chat: data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// SAVE MESSAGE
app.post("/api/chats/:chatId/messages",
optionalAuth, requireAuth, async (req, res) => {
  try {
    const { role, content } = req.body;

    if (!["user", "assistant"].includes(role) ||
        typeof content !== "string" || !content.trim()) {
      return res.status(400).json({ error: "Invalid message." });
    }

    const { data: chat, error: checkError } = await admin
      .from("chats")
      .select("id")
      .eq("id", req.params.chatId)
      .eq("user_id", req.user.id)
      .maybeSingle();

    if (checkError) throw checkError;
    if (!chat) return res.status(404).json({ error: "Chat not found." });

    const { data, error } = await admin
      .from("messages")
      .insert({
        chat_id: chat.id,
        user_id: req.user.id,
        role,
        content
      })
      .select()
      .single();

    if (error) throw error;
    res.json({ message: data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// LOAD MESSAGES
app.get("/api/chats/:chatId/messages",
optionalAuth, requireAuth, async (req, res) => {
  try {
    const { data: chat, error: checkError } = await admin
      .from("chats")
      .select("id")
      .eq("id", req.params.chatId)
      .eq("user_id", req.user.id)
      .maybeSingle();

    if (checkError) throw checkError;
    if (!chat) return res.status(404).json({ error: "Chat not found." });

    const { data, error } = await admin
      .from("messages")
      .select("*")
      .eq("chat_id", chat.id)
      .eq("user_id", req.user.id)
      .order("created_at", { ascending: true });

    if (error) throw error;
    res.json({ messages: data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// RENAME CHAT
app.patch("/api/chats/:chatId", optionalAuth, requireAuth, async (req, res) => {
  try {
    const title = String(req.body.title || "").slice(0, 100);

    const { data, error } = await admin
      .from("chats")
      .update({ title })
      .eq("id", req.params.chatId)
      .eq("user_id", req.user.id)
      .select()
      .single();

    if (error) throw error;
    res.json({ chat: data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// DELETE CHAT
app.delete("/api/chats/:chatId",
optionalAuth, requireAuth, async (req, res) => {
  try {
    const { error } = await admin
      .from("chats")
      .delete()
      .eq("id", req.params.chatId)
      .eq("user_id", req.user.id);

    if (error) throw error;
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});


// AI IMAGE GENERATION + SUPABASE STORAGE
app.post("/api/generate-image", optionalAuth, async (req, res) => {
  try {
    const { prompt } = req.body;

    if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
      return res.status(400).json({ error: "Image prompt required." });
    }

    const apiKey = process.env.POLLINATIONS_API_KEY;

    if (!apiKey) {
      return res.status(500).json({
        error: "Pollinations API key missing."
      });
    }

    const model = "black-forest-labs/flux.1-schnell";

    const imageResponse = await fetch(
      `https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}?model=${model}&width=1024&height=1024`,
      {
        headers: {
          Authorization: `Bearer ${apiKey}`
        }
      }
    );

    if (!imageResponse.ok) {
      const errorText = await imageResponse.text();
      console.error("Pollinations error:", errorText);

      return res.status(502).json({
        error: "Image generation failed. Please try again."
      });
    }

    const imageBuffer = Buffer.from(
      await imageResponse.arrayBuffer()
    );

    const mime = imageResponse.headers.get("content-type") || "image/jpeg";

    if (!mime.startsWith("image/")) {
      return res.status(502).json({
        error: "Invalid image response."
      });
    }

    const extension = mime.includes("png") ? "png" : "jpg";

    const fileName =
      `${Date.now()}-${Math.random().toString(36).slice(2)}.${extension}`;

    const { error: uploadError } = await admin.storage
      .from("nova-images")
      .upload(fileName, imageBuffer, {
        contentType: mime,
        upsert: false
      });

    if (uploadError) throw uploadError;

    const { data: signedData, error: signedError } =
      await admin.storage
        .from("nova-images")
        .createSignedUrl(fileName, 86400);

    if (signedError) throw signedError;

    res.json({
      success: true,
      imageUrl: signedData.signedUrl,
      fileName,
      text: "Image generated successfully."
    });

  } catch (error) {
    console.error("Image error:", error);

    res.status(500).json({
      error: error.message || "Image generation failed."
    });
  }
});


// AI CHAT
app.post("/api/chat", optionalAuth, async (req, res) => {
  try {
    const { message, history = [], imageBase64, imageMimeType } = req.body;

    if ((!message || typeof message !== "string") && !imageBase64) {
      return res.status(400).json({ error: "Enter a message." });
    }

    const parts = [];

    if (message) parts.push({ text: message.slice(0, 15000) });

    if (imageBase64) {
      if (
        typeof imageBase64 !== "string" ||
        imageBase64.length > 11 * 1024 * 1024 ||
        !["image/jpeg", "image/png", "image/webp"].includes(imageMimeType)
      ) {
        return res.status(400).json({ error: "Invalid image." });
      }

      parts.push({
        inlineData: {
          mimeType: imageMimeType,
          data: imageBase64
        }
      });
    }

    const contents = [];

    if (Array.isArray(history)) {
      history.slice(-16).forEach(item => {
        if (
          ["user", "model"].includes(item.role) &&
          typeof item.text === "string" &&
          item.text.trim()
        ) {
          contents.push({
            role: item.role,
            parts: [{ text: item.text.slice(0, 10000) }]
          });
        }
      });
    }

    contents.push({ role: "user", parts });

    const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": process.env.GEMINI_API_KEY
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{
              text: "You are Nova AI, a helpful assistant. Give accurate and clear answers."
            }]
          },
          contents,
          generationConfig: {
            temperature: 0.6,
            maxOutputTokens: 2048
          }
        })
      }
    );

    const result = await response.json();

    if (!response.ok) {
      return res.status(502).json({
        error: result.error?.message || "Gemini API error."
      });
    }

    const reply = result.candidates?.[0]?.content?.parts
      ?.map(p => p.text || "").join("") || "No response received.";

    res.json({ reply });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "AI server error." });
  }
});

app.get("/api/health", (req, res) => {
  res.json({ status: "Nova AI running" });
});

app.listen(PORT, () => {
  console.log("Nova AI running on port " + PORT);
});
=======

require("dotenv").config();

const express = require("express");
const cors = require("cors");
const { createClient } = require("@supabase/supabase-js");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: "12mb" }));
app.use(express.static(__dirname));

const supabaseUrl = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !anonKey || !serviceKey || !process.env.GEMINI_API_KEY) {
  throw new Error("Missing environment variables in .env");
}

const admin = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false }
});


console.log("SUPABASE URL loaded:", !!process.env.SUPABASE_URL);
console.log("SERVICE ROLE KEY loaded:", !!serviceKey);

if (serviceKey) {
  try {
    const payload = JSON.parse(
      Buffer.from(serviceKey.split(".")[1], "base64url").toString()
    );
    console.log("SUPABASE KEY ROLE:", payload.role);
  } catch {
    console.log("SUPABASE KEY FORMAT: Invalid or not a JWT");
  }
}
const authClient = createClient(supabaseUrl, anonKey, {
  auth: { persistSession: false }
});

function getToken(req) {
  const h = req.headers.authorization || "";
  return h.startsWith("Bearer ") ? h.slice(7) : null;
}

async function optionalAuth(req, res, next) {
  req.user = null;
  const token = getToken(req);

  if (!token) return next();

  try {
    const { data, error } = await authClient.auth.getUser(token);
    if (error || !data.user) {
      return res.status(401).json({ error: "Session expired. Login again." });
    }
    req.user = data.user;
    next();
  } catch {
    res.status(401).json({ error: "Authentication failed." });
  }
}

function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: "Please login first." });
  }
  next();
}

// REGISTER
app.post("/api/register", async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    if (!email || password.length < 8) {
      return res.status(400).json({
        error: "Enter a valid email and password of at least 8 characters."
      });
    }

    const { data, error } = await authClient.auth.signUp({
      email,
      password
    });

    if (error) throw error;

    if (!data.session) {
      return res.status(400).json({
        error: "Account created but no session returned. Check Supabase email confirmation settings."
      });
    }

    res.json({
      token: data.session.access_token,
      user: {
        id: data.user.id,
        email: data.user.email
      }
    });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// LOGIN
app.post("/api/login", async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    if (!email || !password) {
      return res.status(400).json({ error: "Enter email and password." });
    }

    const { data, error } =
      await authClient.auth.signInWithPassword({ email, password });

    if (error) throw error;

    res.json({
      token: data.session.access_token,
      user: {
        id: data.user.id,
        email: data.user.email
      }
    });
  } catch (e) {
    res.status(401).json({ error: e.message });
  }
});

// AUTH CHECK
app.get("/api/me", optionalAuth, requireAuth, (req, res) => {
  res.json({
    user: {
      id: req.user.id,
      email: req.user.email
    }
  });
});

// LOAD CHATS
app.get("/api/chats", optionalAuth, requireAuth, async (req, res) => {
  try {
    const { data, error } = await admin
      .from("chats")
      .select("*")
      .eq("user_id", req.user.id)
      .order("created_at", { ascending: false });

    if (error) throw error;
    res.json({ chats: data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// CREATE CHAT
app.post("/api/chats", optionalAuth, requireAuth, async (req, res) => {
  try {
    const title = String(req.body.title || "New chat").slice(0, 100);

    const { data, error } = await admin
      .from("chats")
      .insert({ user_id: req.user.id, title })
      .select()
      .single();

    if (error) throw error;
    res.json({ chat: data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// SAVE MESSAGE
app.post("/api/chats/:chatId/messages",
optionalAuth, requireAuth, async (req, res) => {
  try {
    const { role, content } = req.body;

    if (!["user", "assistant"].includes(role) ||
        typeof content !== "string" || !content.trim()) {
      return res.status(400).json({ error: "Invalid message." });
    }

    const { data: chat, error: checkError } = await admin
      .from("chats")
      .select("id")
      .eq("id", req.params.chatId)
      .eq("user_id", req.user.id)
      .maybeSingle();

    if (checkError) throw checkError;
    if (!chat) return res.status(404).json({ error: "Chat not found." });

    const { data, error } = await admin
      .from("messages")
      .insert({
        chat_id: chat.id,
        user_id: req.user.id,
        role,
        content
      })
      .select()
      .single();

    if (error) throw error;
    res.json({ message: data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// LOAD MESSAGES
app.get("/api/chats/:chatId/messages",
optionalAuth, requireAuth, async (req, res) => {
  try {
    const { data: chat, error: checkError } = await admin
      .from("chats")
      .select("id")
      .eq("id", req.params.chatId)
      .eq("user_id", req.user.id)
      .maybeSingle();

    if (checkError) throw checkError;
    if (!chat) return res.status(404).json({ error: "Chat not found." });

    const { data, error } = await admin
      .from("messages")
      .select("*")
      .eq("chat_id", chat.id)
      .eq("user_id", req.user.id)
      .order("created_at", { ascending: true });

    if (error) throw error;
    res.json({ messages: data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// RENAME CHAT
app.patch("/api/chats/:chatId", optionalAuth, requireAuth, async (req, res) => {
  try {
    const title = String(req.body.title || "").slice(0, 100);

    const { data, error } = await admin
      .from("chats")
      .update({ title })
      .eq("id", req.params.chatId)
      .eq("user_id", req.user.id)
      .select()
      .single();

    if (error) throw error;
    res.json({ chat: data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// DELETE CHAT
app.delete("/api/chats/:chatId",
optionalAuth, requireAuth, async (req, res) => {
  try {
    const { error } = await admin
      .from("chats")
      .delete()
      .eq("id", req.params.chatId)
      .eq("user_id", req.user.id);

    if (error) throw error;
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});


// AI IMAGE GENERATION + SUPABASE STORAGE
app.post("/api/generate-image", optionalAuth, async (req, res) => {
  try {
    const { prompt } = req.body;

    if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
      return res.status(400).json({ error: "Image prompt required." });
    }

    const apiKey = process.env.POLLINATIONS_API_KEY;

    if (!apiKey) {
      return res.status(500).json({
        error: "Pollinations API key missing."
      });
    }

    const model = "black-forest-labs/flux.1-schnell";

    const imageResponse = await fetch(
      `https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}?model=${model}&width=1024&height=1024`,
      {
        headers: {
          Authorization: `Bearer ${apiKey}`
        }
      }
    );

    if (!imageResponse.ok) {
      const errorText = await imageResponse.text();
      console.error("Pollinations error:", errorText);

      return res.status(502).json({
        error: "Image generation failed. Please try again."
      });
    }

    const imageBuffer = Buffer.from(
      await imageResponse.arrayBuffer()
    );

    const mime = imageResponse.headers.get("content-type") || "image/jpeg";

    if (!mime.startsWith("image/")) {
      return res.status(502).json({
        error: "Invalid image response."
      });
    }

    const extension = mime.includes("png") ? "png" : "jpg";

    const fileName =
      `${Date.now()}-${Math.random().toString(36).slice(2)}.${extension}`;

    const { error: uploadError } = await admin.storage
      .from("nova-images")
      .upload(fileName, imageBuffer, {
        contentType: mime,
        upsert: false
      });

    if (uploadError) throw uploadError;

    const { data: signedData, error: signedError } =
      await admin.storage
        .from("nova-images")
        .createSignedUrl(fileName, 86400);

    if (signedError) throw signedError;

    res.json({
      success: true,
      imageUrl: signedData.signedUrl,
      fileName,
      text: "Image generated successfully."
    });

  } catch (error) {
    console.error("Image error:", error);

    res.status(500).json({
      error: error.message || "Image generation failed."
    });
  }
});


// AI CHAT
app.post("/api/chat", optionalAuth, async (req, res) => {
  try {
    const { message, history = [], imageBase64, imageMimeType } = req.body;

    if ((!message || typeof message !== "string") && !imageBase64) {
      return res.status(400).json({ error: "Enter a message." });
    }

    const parts = [];

    if (message) parts.push({ text: message.slice(0, 15000) });

    if (imageBase64) {
      if (
        typeof imageBase64 !== "string" ||
        imageBase64.length > 11 * 1024 * 1024 ||
        !["image/jpeg", "image/png", "image/webp"].includes(imageMimeType)
      ) {
        return res.status(400).json({ error: "Invalid image." });
      }

      parts.push({
        inlineData: {
          mimeType: imageMimeType,
          data: imageBase64
        }
      });
    }

    const contents = [];

    if (Array.isArray(history)) {
      history.slice(-16).forEach(item => {
        if (
          ["user", "model"].includes(item.role) &&
          typeof item.text === "string" &&
          item.text.trim()
        ) {
          contents.push({
            role: item.role,
            parts: [{ text: item.text.slice(0, 10000) }]
          });
        }
      });
    }

    contents.push({ role: "user", parts });

    const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": process.env.GEMINI_API_KEY
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{
              text: "You are Nova AI, a helpful assistant. Give accurate and clear answers."
            }]
          },
          contents,
          generationConfig: {
            temperature: 0.6,
            maxOutputTokens: 2048
          }
        })
      }
    );

    const result = await response.json();

    if (!response.ok) {
      return res.status(502).json({
        error: result.error?.message || "Gemini API error."
      });
    }

    const reply = result.candidates?.[0]?.content?.parts
      ?.map(p => p.text || "").join("") || "No response received.";

    res.json({ reply });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "AI server error." });
  }
});

app.get("/api/health", (req, res) => {
  res.json({ status: "Nova AI running" });
});

app.listen(PORT, () => {
  console.log("Nova AI running on port " + PORT);
});
>>>>>>> 896caa1e40226b0c265a73595f026ecce2e6d16b
