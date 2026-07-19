// ----------------------------------------------------
// AETHERIS DASHBOARD JAVASCRIPT LOGIC
// handles API fetching, configurations, tabs, and alerts
// ----------------------------------------------------

// Global State
let appConfig = null;
let aggregatedNews = [];
let executionLogs = [];
let currentFilterType = 'all'; // 'all', 'reddit', 'news'

// DOM Elements
const elements = {
  // Config Inputs
  inputPhone: document.getElementById('input-phone'),
  inputApikey: document.getElementById('input-apikey'),
  checkboxWhatsappEnabled: document.getElementById('checkbox-whatsapp-enabled'),
  selectFrequency: document.getElementById('select-frequency'),
  checkboxSchedulerEnabled: document.getElementById('checkbox-scheduler-enabled'),
  
  // Forms & Actions
  formWhatsapp: document.getElementById('form-whatsapp-settings'),
  formScheduler: document.getElementById('form-scheduler-settings'),
  btnTestWhatsapp: document.getElementById('btn-test-whatsapp'),
  btnForceSync: document.getElementById('btn-force-sync'),
  btnToggleApikey: document.getElementById('btn-toggle-apikey'),
  apikeyEyeIcon: document.getElementById('apikey-eye-icon'),
  
  // Status Elements
  schedulerDot: document.getElementById('scheduler-dot'),
  schedulerStatusText: document.getElementById('scheduler-status-text'),
  lastRunText: document.getElementById('last-run-text'),
  
  // RSS Feeds Manager
  sourcesContainer: document.getElementById('sources-list-container'),
  btnShowAddFeed: document.getElementById('btn-show-add-feed'),
  formAddFeed: document.getElementById('form-add-feed'),
  btnCancelAddFeed: document.getElementById('btn-cancel-add-feed'),
  
  // Tabs & Views
  tabButtons: document.querySelectorAll('.tab-btn'),
  tabPanels: document.querySelectorAll('.tab-panel'),
  newsGrid: document.getElementById('news-grid-container'),
  socialGrid: document.getElementById('social-grid-container'),
  logsBody: document.getElementById('logs-body-container'),
  
  // Filters & Search
  inputSearch: document.getElementById('input-search'),
  filterAll: document.getElementById('filter-all'),
  filterRedditOnly: document.getElementById('filter-reddit-only'),
  filterNewsOnly: document.getElementById('filter-news-only'),
  
  // Badges
  badgeNews: document.getElementById('badge-news-count'),
  badgeSocial: document.getElementById('badge-social-count'),
  badgeLogsError: document.getElementById('badge-logs-error'),
  
  // Toasts
  toastContainer: document.getElementById('toast-container-div')
};

// Frequency to Cron Map
const frequencyToCron = {
  'hourly': '0 * * * *',
  'every-6h': '0 */6 * * *',
  'every-12h': '0 */12 * * *',
  'daily-9am': '0 9 * * *',
  'daily-8pm': '0 20 * * *',
  'weekly': '0 9 * * 1'
};

const cronToFrequency = Object.fromEntries(
  Object.entries(frequencyToCron).map(([freq, cron]) => [cron, freq])
);

// Toast Notification Helper
function showToast(title, message, type = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  
  let iconClass = 'fa-circle-info';
  if (type === 'success') iconClass = 'fa-circle-check';
  if (type === 'error') iconClass = 'fa-triangle-exclamation';
  
  toast.innerHTML = `
    <i class="fa-solid ${iconClass}"></i>
    <div class="toast-content">
      <div class="toast-title">${title}</div>
      <div class="toast-message">${message}</div>
    </div>
    <button class="toast-close"><i class="fa-solid fa-xmark"></i></button>
  `;
  
  elements.toastContainer.appendChild(toast);
  
  // Bind close action
  toast.querySelector('.toast-close').addEventListener('click', () => {
    toast.style.animation = 'fadeOut 0.2s ease-out forwards';
    setTimeout(() => toast.remove(), 200);
  });
  
  // Auto remove after 5 seconds
  setTimeout(() => {
    if (toast.parentNode) {
      toast.style.animation = 'fadeOut 0.2s ease-out forwards';
      setTimeout(() => {
        if (toast.parentNode) toast.remove();
      }, 200);
    }
  }, 5000);
}

// Format Datetime Strings
function formatDateTime(isoString) {
  if (!isoString || isoString === 'Never') return 'Never';
  const date = new Date(isoString);
  if (isNaN(date)) return isoString;
  
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

// Initial Configuration Fetch
async function fetchConfig() {
  try {
    const res = await fetch('/api/config');
    if (!res.ok) throw new Error('Failed to retrieve configurations');
    appConfig = await res.json();
    populateConfigUI();
  } catch (error) {
    showToast('Config Load Error', error.message, 'error');
  }
}

// Populate Settings UI from appConfig
function populateConfigUI() {
  if (!appConfig) return;
  
  // WhatsApp form
  elements.inputPhone.value = appConfig.whatsapp.phone || '';
  elements.inputApikey.value = appConfig.whatsapp.apikey || '';
  elements.checkboxWhatsappEnabled.checked = !!appConfig.whatsapp.enabled;
  
  // Scheduler form
  const freq = cronToFrequency[appConfig.scheduler.cronExpression] || appConfig.scheduler.frequency || 'daily-9am';
  elements.selectFrequency.value = freq;
  elements.checkboxSchedulerEnabled.checked = !!appConfig.scheduler.enabled;
  
  // Update header status cards
  const isScheduled = !!appConfig.scheduler.enabled;
  elements.schedulerDot.className = `status-indicator-dot ${isScheduled ? 'active' : 'inactive'}`;
  elements.schedulerStatusText.textContent = isScheduled ? 'Active / Armed' : 'Disabled';
  
  elements.lastRunText.textContent = formatDateTime(appConfig.scheduler.lastRun);
  
  // Render Feed Manager list
  renderFeedsList();
}

// Render Feeds List inside Sidebar
function renderFeedsList() {
  elements.sourcesContainer.innerHTML = '';
  
  if (!appConfig.feeds || appConfig.feeds.length === 0) {
    elements.sourcesContainer.innerHTML = '<li class="text-center text-muted">No feed sources added yet.</li>';
    return;
  }
  
  appConfig.feeds.forEach((feed, index) => {
    const li = document.createElement('li');
    li.className = 'source-item';
    li.innerHTML = `
      <div class="source-info">
        <span class="source-icon ${feed.type}"></span>
        <span class="source-name" title="${feed.url}">${feed.name}</span>
      </div>
      <button class="btn-delete-feed" data-index="${index}" title="Remove feed source">
        <i class="fa-solid fa-trash-can"></i>
      </button>
    `;
    elements.sourcesContainer.appendChild(li);
  });
  
  // Bind delete buttons
  document.querySelectorAll('.btn-delete-feed').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const idx = parseInt(btn.getAttribute('data-index'));
      const removedFeed = appConfig.feeds[idx];
      
      // Remove from array copy
      const updatedFeeds = [...appConfig.feeds];
      updatedFeeds.splice(idx, 1);
      
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
      btn.disabled = true;
      
      await saveConfigPayload({ feeds: updatedFeeds }, `Deleted Feed: ${removedFeed.name}`);
    });
  });
}

// Send PUT update to server for configurations
async function saveConfigPayload(payload, successMessage = 'Settings saved successfully') {
  try {
    const res = await fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    
    if (!res.ok) {
      const data = await res.json();
      throw new Error(data.error || 'Failed to update backend configuration');
    }
    
    const data = await res.json();
    appConfig = data.config;
    populateConfigUI();
    showToast('Success', successMessage, 'success');
  } catch (error) {
    showToast('Update Failed', error.message, 'error');
  }
}

// Fetch Logs
async function fetchLogs() {
  try {
    const res = await fetch('/api/logs');
    if (!res.ok) throw new Error('Failed to load logs');
    executionLogs = await res.json();
    renderLogsUI();
  } catch (error) {
    console.error('Logs fetch error:', error);
  }
}

// Render System Logs
function renderLogsUI() {
  elements.logsBody.innerHTML = '';
  
  // Check for recent errors to light up warning badge
  const hasErrors = executionLogs.some(log => log.status === 'error');
  if (hasErrors) {
    elements.badgeLogsError.classList.remove('hidden');
  } else {
    elements.badgeLogsError.classList.add('hidden');
  }
  
  if (executionLogs.length === 0) {
    elements.logsBody.innerHTML = `
      <tr>
        <td colspan="4" class="text-center text-muted">No logs recorded in this session.</td>
      </tr>
    `;
    return;
  }
  
  executionLogs.forEach(log => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="log-time">${formatDateTime(log.timestamp)}</td>
      <td>
        <span class="badge-status ${log.status}">
          <i class="fa-solid ${log.status === 'success' ? 'fa-check' : 'fa-xmark'}"></i>
          ${log.status}
        </span>
      </td>
      <td style="font-weight: 600;">${log.message}</td>
      <td class="log-details">${log.details || 'N/A'}</td>
    `;
    elements.logsBody.appendChild(tr);
  });
}

// Fetch and Render News Grid
async function fetchNews() {
  try {
    // Show spinner inside loaders
    elements.newsGrid.innerHTML = `
      <div class="loading-state">
        <i class="fa-solid fa-circle-notch fa-spin"></i>
        <span>Aggregating news from AI sources...</span>
      </div>
    `;
    elements.socialGrid.innerHTML = `
      <div class="loading-state">
        <i class="fa-solid fa-circle-notch fa-spin"></i>
        <span>Fetching discussions...</span>
      </div>
    `;

    const res = await fetch('/api/news');
    if (!res.ok) throw new Error('Aggregator failed to collect news');
    
    aggregatedNews = await res.json();
    renderNewsUI();
  } catch (error) {
    showToast('Feed Sync Error', error.message, 'error');
    elements.newsGrid.innerHTML = `
      <div class="empty-state">
        <i class="fa-solid fa-triangle-exclamation"></i>
        <h3>Feed compilation failed</h3>
        <p>${error.message}</p>
      </div>
    `;
    elements.socialGrid.innerHTML = elements.newsGrid.innerHTML;
  }
}

// Render News cards into Grids
function renderNewsUI() {
  const query = elements.inputSearch.value.trim().toLowerCase();
  
  // Filter by query and category
  const filtered = aggregatedNews.filter(article => {
    const matchesQuery = article.title.toLowerCase().includes(query) || 
                         article.contentSnippet.toLowerCase().includes(query) ||
                         article.sourceName.toLowerCase().includes(query);
    
    if (!matchesQuery) return false;
    
    if (currentFilterType === 'reddit') return article.sourceType === 'reddit';
    if (currentFilterType === 'news') return article.sourceType === 'news';
    return true; // 'all'
  });
  
  // Separate into Tabs lists
  const generalArticles = filtered;
  const redditArticles = filtered.filter(a => a.sourceType === 'reddit');
  
  // Update badge counters
  elements.badgeNews.textContent = aggregatedNews.length;
  elements.badgeSocial.textContent = aggregatedNews.filter(a => a.sourceType === 'reddit').length;
  
  // RENDER TAB 1: General Aggregated
  renderCardGrid(elements.newsGrid, generalArticles, 'No articles matched your filters.');
  
  // RENDER TAB 2: Reddit Social
  renderCardGrid(elements.socialGrid, redditArticles, 'No Reddit discussions found matching your filter.');
}

// Grid card rendering helper
function renderCardGrid(container, list, emptyMessage) {
  container.innerHTML = '';
  
  if (list.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <i class="fa-solid fa-folder-open"></i>
        <h3>No updates found</h3>
        <p>${emptyMessage}</p>
      </div>
    `;
    return;
  }
  
  list.forEach(article => {
    const card = document.createElement('article');
    card.className = 'article-card';
    
    const formattedDate = formatDateTime(article.pubDate);
    const sourceIcon = article.sourceType === 'reddit' ? 'fa-brands fa-reddit' : 'fa-solid fa-rss';
    
    card.innerHTML = `
      <div class="article-meta">
        <span class="article-source ${article.sourceType}">
          <i class="${sourceIcon}"></i>
          ${article.sourceName}
        </span>
        <span class="article-date">${formattedDate}</span>
      </div>
      <h3 class="article-title">${article.title}</h3>
      <p class="article-snippet">${article.contentSnippet || 'No summary snippet details available.'}</p>
      <div class="article-footer">
        <span class="article-author" title="${article.creator}">By: ${article.creator}</span>
        <a href="${article.link}" target="_blank" rel="noopener noreferrer" class="btn-read-more">
          Read article <i class="fa-solid fa-arrow-right-long"></i>
        </a>
      </div>
    `;
    container.appendChild(card);
  });
}

// Tab bar triggers
function initTabNavigation() {
  elements.tabButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      // Deactivate all
      elements.tabButtons.forEach(b => b.classList.remove('active'));
      elements.tabPanels.forEach(p => p.classList.remove('active'));
      
      // Activate target
      btn.classList.add('active');
      const targetPanelId = btn.getAttribute('data-tab');
      document.getElementById(targetPanelId).classList.add('active');
      
      // Show/Hide filter bar on logs tab
      if (targetPanelId === 'tab-logs') {
        document.getElementById('search-filter-container').classList.add('hidden');
      } else {
        document.getElementById('search-filter-container').classList.remove('hidden');
      }
    });
  });
}

// Settings form submission bindings
function initFormBindings() {
  
  // 1. Eye icon inside password input
  elements.btnToggleApikey.addEventListener('click', () => {
    const isPass = elements.inputApikey.type === 'password';
    elements.inputApikey.type = isPass ? 'text' : 'password';
    elements.apikeyEyeIcon.className = isPass ? 'fa-solid fa-eye-slash' : 'fa-solid fa-eye';
  });

  // 2. Save WhatsApp settings
  elements.formWhatsapp.addEventListener('submit', async (e) => {
    e.preventDefault();
    const phone = elements.inputPhone.value.trim();
    const apikey = elements.inputApikey.value.trim();
    const enabled = elements.checkboxWhatsappEnabled.checked;
    
    const saveBtn = document.getElementById('btn-save-whatsapp');
    const origHtml = saveBtn.innerHTML;
    saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';
    saveBtn.disabled = true;
    
    await saveConfigPayload({
      whatsapp: { phone, apikey, enabled }
    }, 'WhatsApp settings updated successfully.');
    
    saveBtn.innerHTML = origHtml;
    saveBtn.disabled = false;
    
    fetchLogs(); // updates logs list
  });

  // 3. Test Connection
  elements.btnTestWhatsapp.addEventListener('click', async () => {
    const phone = elements.inputPhone.value.trim();
    const apikey = elements.inputApikey.value.trim();
    
    if (!phone || !apikey) {
      showToast('Validation Error', 'Please input Phone number and API key to run a connection test.', 'error');
      return;
    }
    
    elements.btnTestWhatsapp.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Testing...';
    elements.btnTestWhatsapp.disabled = true;
    
    try {
      const res = await fetch('/api/test-whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, apikey })
      });
      
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Server rejected test alert call');
      
      showToast('Connection Test Succeeded', 'A test alert message was sent. Check your WhatsApp!', 'success');
    } catch (error) {
      showToast('WhatsApp Test Failed', error.message, 'error');
    } finally {
      elements.btnTestWhatsapp.innerHTML = '<i class="fa-solid fa-envelope-open-text"></i> Test Alert';
      elements.btnTestWhatsapp.disabled = false;
      fetchLogs();
    }
  });

  // 4. Save Scheduler settings
  elements.formScheduler.addEventListener('submit', async (e) => {
    e.preventDefault();
    const frequency = elements.selectFrequency.value;
    const enabled = elements.checkboxSchedulerEnabled.checked;
    const cronExpression = frequencyToCron[frequency];
    
    const applyBtn = document.getElementById('btn-save-scheduler');
    const origHtml = applyBtn.innerHTML;
    applyBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Syncing...';
    applyBtn.disabled = true;
    
    await saveConfigPayload({
      scheduler: { frequency, cronExpression, enabled }
    }, `Scheduler configured to run: ${frequency}`);
    
    applyBtn.innerHTML = origHtml;
    applyBtn.disabled = false;
    
    fetchLogs();
  });

  // 5. Force Sync Newsletter Delivery
  elements.btnForceSync.addEventListener('click', async () => {
    elements.btnForceSync.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Syncing...';
    elements.btnForceSync.disabled = true;
    elements.btnForceSync.classList.remove('btn-glow');
    
    try {
      const res = await fetch('/api/trigger', { method: 'POST' });
      const data = await res.json();
      
      if (!res.ok) throw new Error(data.error || 'Trigger failed');
      
      showToast('Broadcast Completed', 'Curated briefing compiled and dispatched to WhatsApp!', 'success');
      
      // refresh dashboard data
      await fetchConfig();
      await fetchLogs();
      await fetchNews();
    } catch (error) {
      showToast('Sync Failed', error.message, 'error');
    } finally {
      elements.btnForceSync.innerHTML = '<i class="fa-solid fa-paper-plane"></i> <span>Sync & Send Now</span>';
      elements.btnForceSync.disabled = false;
      elements.btnForceSync.classList.add('btn-glow');
      fetchLogs();
    }
  });

  // 6. RSS feeds inline add/remove modal toggles
  elements.btnShowAddFeed.addEventListener('click', () => {
    elements.formAddFeed.classList.toggle('hidden');
    elements.btnShowAddFeed.classList.toggle('hidden');
  });

  elements.btnCancelAddFeed.addEventListener('click', () => {
    elements.formAddFeed.classList.add('hidden');
    elements.btnShowAddFeed.classList.remove('hidden');
    elements.formAddFeed.reset();
  });

  elements.formAddFeed.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('input-feed-name').value.trim();
    const url = document.getElementById('input-feed-url').value.trim();
    const type = document.getElementById('select-feed-type').value;
    
    const submitBtn = elements.formAddFeed.querySelector('button[type="submit"]');
    submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Add';
    submitBtn.disabled = true;
    
    const updatedFeeds = [...appConfig.feeds, { name, url, type }];
    
    await saveConfigPayload({ feeds: updatedFeeds }, `Added RSS feed source: ${name}`);
    
    submitBtn.innerHTML = 'Add Source';
    submitBtn.disabled = false;
    
    // reset form toggles
    elements.formAddFeed.classList.add('hidden');
    elements.btnShowAddFeed.classList.remove('hidden');
    elements.formAddFeed.reset();
    
    // refetch news with new feed source
    fetchNews();
  });
}

// Filter and Search bindings
function initFilterBindings() {
  
  // Real-time keyword filter keyup
  elements.inputSearch.addEventListener('keyup', () => {
    renderNewsUI();
  });

  // Source categorization buttons
  const filterBtns = [elements.filterAll, elements.filterRedditOnly, elements.filterNewsOnly];
  
  elements.filterAll.addEventListener('click', () => {
    setActiveFilterClass(elements.filterAll);
    currentFilterType = 'all';
    renderNewsUI();
  });
  
  elements.filterRedditOnly.addEventListener('click', () => {
    setActiveFilterClass(elements.filterRedditOnly);
    currentFilterType = 'reddit';
    renderNewsUI();
  });
  
  elements.filterNewsOnly.addEventListener('click', () => {
    setActiveFilterClass(elements.filterNewsOnly);
    currentFilterType = 'news';
    renderNewsUI();
  });
  
  function setActiveFilterClass(activeBtn) {
    filterBtns.forEach(btn => btn.classList.remove('active-filter'));
    activeBtn.classList.add('active-filter');
  }
}

// App Initialization entry point
async function initApp() {
  initTabNavigation();
  initFormBindings();
  initFilterBindings();
  
  // Initial page load sequences
  await fetchConfig();
  await fetchLogs();
  
  // Load news list on boot
  fetchNews();
}

// Boot
document.addEventListener('DOMContentLoaded', initApp);
