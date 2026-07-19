import express from 'express';
import cors from 'cors';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import cron from 'node-cron';
import Parser from 'rss-parser';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const CONFIG_PATH = path.join(__dirname, 'config.json');
const LOGS_PATH = path.join(__dirname, 'logs.json');

// Global cron task handle
let activeCronTask = null;

// Helper to read config
async function readConfig() {
  try {
    const data = await fs.readFile(CONFIG_PATH, 'utf-8');
    return JSON.parse(data);
  } catch (error) {
    console.error('Error reading config, using defaults:', error);
    return { whatsapp: { phone: '', apikey: '', enabled: false }, scheduler: { frequency: 'daily-9am', cronExpression: '0 9 * * *', enabled: false, lastRun: 'Never', nextRun: 'Never' }, feeds: [] };
  }
}

// Helper to write config
async function writeConfig(config) {
  await fs.writeFile(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf-8');
}

// Helper to read logs
async function readLogs() {
  try {
    const data = await fs.readFile(LOGS_PATH, 'utf-8');
    return JSON.parse(data);
  } catch (error) {
    return [];
  }
}

// Helper to add log entry
async function addLog(status, message, details = '') {
  try {
    const logs = await readLogs();
    const newLog = {
      id: Date.now().toString(),
      timestamp: new Date().toISOString(),
      status, // 'success' or 'error'
      message,
      details
    };
    logs.unshift(newLog); // Newest first
    // Limit to last 100 logs
    const trimmedLogs = logs.slice(0, 100);
    await fs.writeFile(LOGS_PATH, JSON.stringify(trimmedLogs, null, 2), 'utf-8');
    return newLog;
  } catch (error) {
    console.error('Failed to write log:', error);
  }
}

// Custom RSS fetcher with custom user-agent to bypass Reddit 429
async function fetchAndParseFeed(feed) {
  const parser = new Parser();
  try {
    const response = await fetch(feed.url, {
      headers: {
        'User-Agent': 'AetherisAIHub/1.0 (contact: tech@aetherisaihub.local)'
      },
      signal: AbortSignal.timeout(10000) // 10s timeout
    });

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const xmlText = await response.text();
    const parsed = await parser.parseString(xmlText);

    return (parsed.items || []).map(item => ({
      title: item.title || 'No Title',
      link: item.link || '#',
      pubDate: item.pubDate || item.isoDate || new Date().toISOString(),
      creator: item.creator || item.author || feed.name,
      contentSnippet: item.contentSnippet || '',
      sourceName: feed.name,
      sourceType: feed.type,
      isoDate: item.isoDate || new Date(item.pubDate).toISOString() || new Date().toISOString()
    }));
  } catch (error) {
    console.error(`Error fetching feed ${feed.name}:`, error.message);
    // Return empty list on failure, don't crash the whole aggregator
    return [];
  }
}

// Core Aggregator: fetches all feeds, merges and sorts
async function aggregateAllNews() {
  const config = await readConfig();
  const feedPromises = config.feeds.map(feed => fetchAndParseFeed(feed));
  const results = await Promise.all(feedPromises);
  
  // Flatten array
  const allItems = results.flat();
  
  // Sort items by date descending (newest first)
  allItems.sort((a, b) => new Date(b.isoDate) - new Date(a.isoDate));
  
  return allItems;
}

// Format WhatsApp Message
function formatWhatsAppNewsletter(items) {
  const redditItems = items.filter(i => i.sourceType === 'reddit').slice(0, 4);
  const newsItems = items.filter(i => i.sourceType === 'news').slice(0, 4);

  const dateStr = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });

  let message = `🤖 *AETHERIS AI NEWS BRIEF* 🤖\n_${dateStr}_\n\n`;

  if (redditItems.length > 0) {
    message += `🔥 *Reddit AI Trends*\n`;
    redditItems.forEach(item => {
      // Clean title from special characters if needed, bold titles
      message += `• *${item.title.trim()}* (${item.sourceName})\n  🔗 ${item.link}\n\n`;
    });
  }

  if (newsItems.length > 0) {
    message += `📰 *Top AI News developments*\n`;
    newsItems.forEach(item => {
      message += `• *${item.title.trim()}* (${item.sourceName})\n  🔗 ${item.link}\n\n`;
    });
  }

  if (redditItems.length === 0 && newsItems.length === 0) {
    message += `No new updates found today. Please check back later.\n`;
  }

  message += `⚡ _Sent by Aetheris Dashboard Hub_`;
  return message;
}

// Send message via CallMeBot API
async function sendWhatsAppMessage(phone, apiKey, text) {
  if (!phone || !apiKey) {
    throw new Error('Missing phone number or API key settings.');
  }

  // Format phone: remove spaces and non-numeric characters except +
  const cleanedPhone = phone.replace(/[^0-9+]/g, '');
  const encodedText = encodeURIComponent(text);
  const url = `https://api.callmebot.com/whatsapp.php?source=HA&phone=${cleanedPhone}&apikey=${apiKey}&text=${encodedText}`;

  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  const responseText = await response.text();

  if (!response.ok) {
    throw new Error(`CallMeBot returned status ${response.status}: ${responseText}`);
  }

  // CallMeBot sometimes returns 200 with an HTML error page, check if response contains success markers
  if (responseText.includes('Error') || responseText.includes('invalid') || responseText.includes('wrong')) {
    throw new Error(`CallMeBot API error: ${responseText}`);
  }

  return responseText;
}

// Main sequence: aggregate news, format, and broadcast to WhatsApp
async function executeNewsletterBroadcast() {
  const config = await readConfig();
  if (!config.whatsapp.phone || !config.whatsapp.apikey) {
    const errorMsg = 'WhatsApp credentials not configured. Broadcast skipped.';
    console.warn(errorMsg);
    await addLog('error', 'Broadcast Skipped', errorMsg);
    return false;
  }

  console.log('Starting newsletter aggregation...');
  try {
    const news = await aggregateAllNews();
    const messageText = formatWhatsAppNewsletter(news);
    
    console.log('Sending compiled newsletter to WhatsApp...');
    await sendWhatsAppMessage(config.whatsapp.phone, config.whatsapp.apikey, messageText);
    
    // Log success
    const preview = news.slice(0, 3).map(n => n.title).join(', ');
    await addLog('success', 'Newsletter sent successfully', `Sent ${news.length} aggregated news items. Top items: ${preview}`);
    
    // Update last run timestamp in config
    config.scheduler.lastRun = new Date().toISOString();
    await writeConfig(config);
    return true;
  } catch (error) {
    console.error('Failed to run newsletter broadcast:', error);
    await addLog('error', 'Newsletter broadcast failed', error.message);
    return false;
  }
}

// Schedule Manager
function initCronScheduler(cronExpression, enabled) {
  // Stop existing cron job
  if (activeCronTask) {
    activeCronTask.stop();
    activeCronTask = null;
    console.log('Stopped active cron task.');
  }

  if (!enabled) {
    console.log('Scheduler is disabled in configuration.');
    return;
  }

  if (!cron.validate(cronExpression)) {
    console.error(`Invalid cron expression: "${cronExpression}". Scheduler not started.`);
    addLog('error', 'Scheduler Start Failed', `Invalid cron expression: "${cronExpression}"`);
    return;
  }

  console.log(`Scheduling auto-broadcast with expression: "${cronExpression}"`);
  activeCronTask = cron.schedule(cronExpression, async () => {
    console.log('Cron trigger fired! Running automated newsletter delivery...');
    await executeNewsletterBroadcast();
  });
}

// HTTP API Routes

// 1. Get Config
app.get('/api/config', async (req, res) => {
  try {
    const config = await readConfig();
    // Hide api key from raw response if wanted, but since it is a local app it's fine
    res.json(config);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 2. Update Config
app.post('/api/config', async (req, res) => {
  try {
    const { whatsapp, scheduler, feeds } = req.body;
    const config = await readConfig();

    if (whatsapp) config.whatsapp = { ...config.whatsapp, ...whatsapp };
    if (scheduler) config.scheduler = { ...config.scheduler, ...scheduler };
    if (feeds) config.feeds = feeds;

    await writeConfig(config);

    // Re-initialize scheduler with new settings
    initCronScheduler(config.scheduler.cronExpression, config.scheduler.enabled);

    res.json({ message: 'Configuration updated successfully', config });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 3. Get Logs
app.get('/api/logs', async (req, res) => {
  try {
    const logs = await readLogs();
    res.json(logs);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 4. Get Current Aggregated News
app.get('/api/news', async (req, res) => {
  try {
    const news = await aggregateAllNews();
    res.json(news);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 5. Test WhatsApp Connection
app.post('/api/test-whatsapp', async (req, res) => {
  try {
    const { phone, apikey } = req.body;
    if (!phone || !apikey) {
      return res.status(400).json({ error: 'Phone number and API key are required.' });
    }

    const testMessage = `🤖 *Aetheris Alert Test* 🤖\n\nYour WhatsApp connection is configured correctly! You will receive AI news updates here.`;
    await sendWhatsAppMessage(phone, apikey, testMessage);

    await addLog('success', 'WhatsApp Connection Test Succeeded', `Test message sent to ${phone}`);
    res.json({ message: 'Test message sent successfully' });
  } catch (error) {
    console.error('WhatsApp Test Connection Failed:', error.message);
    await addLog('error', 'WhatsApp Connection Test Failed', error.message);
    res.status(500).json({ error: error.message });
  }
});

// 6. Manual Newsletter Trigger
app.post('/api/trigger', async (req, res) => {
  try {
    const success = await executeNewsletterBroadcast();
    if (success) {
      res.json({ message: 'Newsletter compiled and sent successfully to WhatsApp' });
    } else {
      res.status(500).json({ error: 'Failed to send newsletter. Check logs for details.' });
    }
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Startup Initialization
async function startServer() {
  const config = await readConfig();
  // Start background scheduler on boot
  initCronScheduler(config.scheduler.cronExpression, config.scheduler.enabled);

  app.listen(PORT, () => {
    console.log(`==================================================`);
    console.log(`🤖 AETHERIS HUB SERVER RUNNING ON PORT ${PORT}`);
    console.log(`🔗 Dashboard: http://localhost:${PORT}`);
    console.log(`==================================================`);
  });
}

startServer();
