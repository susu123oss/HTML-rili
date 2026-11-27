const apiBase = '/api';
const colors = ['#4361ee', '#3a0ca3', '#4cc9f0', '#4CAF50', '#ff9800', '#f44336', '#9c27b0', '#00bcd4', '#795548', '#607d8b'];
const monthNames = ['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月'];

const jobTitles = [
  '结构工程师',
  '助理结构工程师',
  '电气工程师',
  '助理电气工程师',
  '测试工程师',
  '技术员',
  '储备干部'
];
const savedLoginKey = 'calendarSavedLogin';
const loginHistoryKey = 'calendarLoginHistoryV1';
const savedLoginAccountsKey = 'calendarSavedLoginAccountsV1';
const reminderSettingsKey = 'calendarReminderSettingsV1';
const reminderFiredKeyPrefix = 'calendarReminderFiredV1';

const state = {
  token: localStorage.getItem('calendarToken') || '',
  user: null,
  users: [],
  memos: [],
  memoMonthCache: new Map(),
  reminders: [],
  reminderError: '',
  reminderRequestVersion: 0,
  reminderAutoCloseTimer: null,
  reminderFilter: 'all',
  selectedReminderIds: new Set(),
  engineerNotifications: [],
  notificationEtag: '',
  notificationIdsKey: '',
  notificationEtagToken: '',
  notificationPollBusy: false,
  reminderEtag: '',
  weeklyMemosEtag: '',
  weeklySummariesEtag: '',
  memoEtag: '',
  memoRangeKey: '',
  sessionVersion: 0,
  memoRequestVersion: 0,
  memoDetailRequestVersion: 0,
  initialLoadSessionVersion: null,
  memoRequestController: null,
  currentDate: new Date(),
  monthsToShow: Number(localStorage.getItem('calendarMonthCount') || 1),
  selectedUserId: 'all',
  calendarStatusFilter: 'all',
  leaderboardMode: localStorage.getItem('calendarLeaderboardMode') || 'strip',
  selectedMemoId: null,
  dailyDetailDate: new Date(),
  dailyDetailFilter: 'all',
  selectedAgendaDate: '',
  themePreference: localStorage.getItem('appThemePreference') || 'system',
  themeMode: 'light',
  selectedMemoColor: colors[0],
  selectedTaskColor: colors[0],
  taskAssigneeMode: 'multi',
  taskAssigneeIds: [],
  excelSelectedUserIds: null,
  activeView: 'calendar',
  dashboardRiskFilter: 'risk',
  dashboardTaskFilter: 'all',
  dashboardTaskOwnerId: null,
  dashboardTaskDate: '',
  dashboardTaskQuery: '',
  dashboardTaskLimit: 25,
  dashboardReturnScrollY: null,
  opsStatus: null,
  realtimeRefreshTimer: null,
  realtimeRefreshBusy: false,
  dueReminderTimer: null,
  dueReminderCheckBusy: false,
  detailDraftFromQuickAdd: false,
  memoSaveBusy: false,
  taskPublishBusy: false,
  weeklyMemos: [],
  weeklySummaries: [],
  weeklyDataRangeKey: '',
  weeklyDataLoadingKey: '',
  weeklyDataErrorKey: '',
  weeklyDataError: '',
  weeklyRequestVersion: 0,
  weeklyRequestController: null,
  weeklyPlanView: 'team',
  weeklyTargetUserId: null,
  highlightWeeklyMemoId: null,
  weeklyMobileDay: null,
  weeklySummaryDrafts: {}
};

const $ = (id) => document.getElementById(id);
const pad = (value) => String(value).padStart(2, '0');
const dateKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const monthKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
const roleName = (role) => ({ admin: '管理员', staff: '普通员工' }[role] || '普通员工');
const editableRoles = ['staff'];
const displayUserRole = (user) => user?.jobTitle || roleName(user?.role);
const displayUserRoleDept = (user) => [displayUserRole(user), user?.departmentName].filter(Boolean).join(' · ');
const canManageWorkspace = () => state.user?.role === 'admin';
const setElementVisible = (id, visible) => {
  const element = $(id);
  if (!element) return;
  element.hidden = !visible;
  element.style.display = visible ? '' : 'none';
};
const dialogFocusOrigins = new WeakMap();
const dialogOrder = [];
const dialogFocusable = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const editorDraftPrefix = 'calendarEditorDraftV1';
const editorDraftSessions = { memo: null, weekly: null, report: null };
let weeklyEditorOpenVersion = 0;
let editorNavigationVersion = 0;
let editorLastView = state.activeView;

function memoEditorServerValues(memo) {
  return {
    title: memo.title || '', content: memo.content || '', date: memo.date,
    dueTime: toLocalDateTimeInput(memo.dueTime), color: memo.color || colors[0],
    completed: Boolean(memo.completed || (!canManageWorkspace() && memoDeliveryStatus(memo) === 'submitted')),
    weeklyPlan: memo.planKind === 'plan', actualDeliverable: memo.actualDeliverable || ''
  };
}

function memoEditorServerSource(memo) {
  return { ...memoEditorServerValues(memo), ownerId: memo.ownerId,
    completed: Boolean(memo.completed), deliveryStatus: memo.deliveryStatus,
    rolloverToId: memo.rolloverToId || null };
}

function weeklyEditorServerValues(summary) {
  return Object.fromEntries(['goals', 'deliverables', 'actual', 'risks'].map(field =>
    [field, summary[field] || '']));
}

async function fetchWeeklyEditorSummary(ownerId, weekStart) {
  const params = new URLSearchParams({ startWeek: weekStart, weeks: '1', userId: String(ownerId) });
  const data = await request(`/memos/weekly-summaries?${params}`);
  if (!Array.isArray(data.summaries)) throw new Error('周目标数据格式无效');
  return data.summaries.find(s => Number(s.ownerId) === Number(ownerId) && s.weekStart === weekStart)
    || { ownerId, weekStart, goals: '', deliverables: '', actual: '', risks: '' };
}

function markEditorSourceChanged(kind, session, latestValues, latestSource, submittedValues) {
  const isActive = editorDraftIsCurrent(session) && editorDraftSessions[kind] === session;
  const record = { version: 1, base: session.baseline,
    values: isActive ? session.readValues() : submittedValues, savedAt: Date.now() };
  try { localStorage.setItem(session.key, JSON.stringify(record)); } catch (_) {
    if (isActive) showGlobalToast('本机草稿保存失败，请先复制当前内容。', 'warning');
    return;
  }
  if (!isActive) return;
  session.pending = record;
  session.baseline = latestValues;
  session.serverSource = latestSource;
  session.restoring = true;
  session.applyValues(latestValues);
  session.restoring = false;
  session.lastValues = null;
  setEditorDraftStatus(kind, '服务器内容已有更新，你的草稿已保留，请恢复并核对后再保存。', true);
}

function readMemoEditorValues() {
  return {
    title: $('memoTitle').value,
    content: $('memoContent').value,
    date: $('memoDate').value,
    dueTime: $('memoDueTime').value,
    color: state.selectedMemoColor,
    completed: $('memoCompleted').checked,
    weeklyPlan: $('memoWeeklyPlan').checked,
    actualDeliverable: $('memoActualDeliverable').value
  };
}

function applyMemoEditorValues(values) {
  $('memoTitle').value = values.title;
  $('memoContent').value = values.content;
  $('memoDate').value = values.date;
  setMemoDuePickerValue(values.dueTime);
  state.selectedMemoColor = values.color;
  renderColorOptions(values.color, 'memo');
  const select = $('memoActualDeliverable');
  if (values.actualDeliverable && !Array.from(select.options).some(o => o.value === values.actualDeliverable)) {
    const option = new Option(values.actualDeliverable, values.actualDeliverable);
    option.dataset.custom = 'true';
    select.add(option);
  }
  select.value = values.actualDeliverable;
  $('memoDeliveryPanel')?.classList.toggle('has-value', Boolean(values.actualDeliverable));
  renderCustomDeliveryOptions();
  $('memoCompleted').checked = values.completed;
  $('memoWeeklyPlan').checked = values.weeklyPlan;
  syncMemoCompletedState();
  updateMarkdownPreview();
}

function readWeeklyEditorValues() {
  return Object.fromEntries(['Goals', 'Deliverables', 'Actual', 'Risks'].map(field =>
    [field.toLowerCase(), $(`wpField${field}`).value]));
}

function applyWeeklyEditorValues(values) {
  ['Goals', 'Deliverables', 'Actual', 'Risks'].forEach(field => {
    $(`wpField${field}`).value = values[field.toLowerCase()];
  });
}

function editorDraftIsCurrent(session) {
  return session && session.actorId === String(state.user?.id || '')
    && session.sessionVersion === state.sessionVersion;
}

function editorDraftValuesEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function readEditorDraft(session) {
  try {
    const record = JSON.parse(localStorage.getItem(session.key) || 'null');
    const validValues = values => values && Object.keys(session.baseline).every(field =>
      typeof values[field] === typeof session.baseline[field]);
    if (!record || record.version !== 1 || !validValues(record.values) || !validValues(record.base)) return null;
    if (record.pending && (!validValues(record.pending.values) || !validValues(record.pending.base))) return null;
    return record;
  } catch (_) {
    return null;
  }
}

function setEditorDraftStatus(kind, message, pending = false, error = false) {
  const status = $(`${kind}DraftStatus`);
  if (!status) return;
  status.hidden = !message;
  status.classList.toggle('is-warning', pending || error);
  status.querySelector('[data-draft-message]').textContent = message;
  status.querySelector('[data-draft-restore]').hidden = !pending;
  status.querySelector('[data-draft-discard]').hidden = !message;
}

function startEditorDraft(kind, scope, ownerId, readValues, applyValues, hasServerSource = true) {
  const session = {
    actorId: String(state.user.id), sessionVersion: state.sessionVersion,
    ownerId: Number(ownerId), key: `${editorDraftPrefix}:${state.user.id}:${kind}:${scope}`,
    baseline: readValues(), readValues, applyValues, pending: null, lastValues: null
  };
  editorDraftSessions[kind] = session;
  setEditorDraftStatus(kind, '');
  let record = readEditorDraft(session);
  if (record && editorDraftValuesEqual(record.values, session.baseline)) {
    if (record.pending) record = record.pending;
    else {
      try { localStorage.removeItem(session.key); } catch (_) {}
      return;
    }
  }
  if (!record) return;
  if (hasServerSource && !editorDraftValuesEqual(record.base, session.baseline)) {
    session.pending = record;
    setEditorDraftStatus(kind, '原内容已有更新，旧草稿仍保留，请选择是否恢复。', true);
    return;
  }
  session.pending = record.pending || null;
  session.restoring = true;
  applyValues(record.values);
  session.restoring = false;
  session.lastValues = JSON.stringify(record.values);
  setEditorDraftStatus(kind, session.pending
    ? '已恢复最近编辑，另有旧草稿可恢复。'
    : '已恢复未保存的草稿，仅保存在本机。', Boolean(session.pending));
}

function persistEditorDraft(kind) {
  const session = editorDraftSessions[kind];
  if (!editorDraftIsCurrent(session) || session.restoring) return;
  const values = session.readValues();
  if (editorDraftValuesEqual(values, session.baseline)) {
    if (!session.pending) {
      try { localStorage.removeItem(session.key); } catch (_) {}
      session.lastValues = null;
      setEditorDraftStatus(kind, '');
    }
    return;
  }
  const serialized = JSON.stringify(values);
  if (session.lastValues === serialized) return;
  try {
    // Keep a conflicting old draft as well as any new typing until the user chooses.
    localStorage.setItem(session.key, JSON.stringify({
      version: 1, base: session.baseline, values, savedAt: Date.now(),
      ...(session.pending ? { pending: session.pending } : {})
    }));
    session.lastValues = serialized;
    session.storageError = false;
    setEditorDraftStatus(kind, session.pending
      ? '新编辑已保留在本机，旧草稿仍可恢复。'
      : '草稿已自动保留在本机，尚未保存到服务器。', Boolean(session.pending));
  } catch (_) {
    setEditorDraftStatus(kind, '本机无法保存草稿，请及时保存或复制内容。', false, true);
    if (!session.storageError) showGlobalToast('本机草稿保存失败，请及时保存或复制内容。', 'warning');
    session.storageError = true;
  }
}

function finishEditorDraft(kind) {
  persistEditorDraft(kind);
  editorDraftSessions[kind] = null;
  setEditorDraftStatus(kind, '');
}

function completeEditorDraftSave(kind, session, submittedValues, submittedRecord, savedBaseline) {
  if (!session) return true;
  if (editorDraftIsCurrent(session) && editorDraftSessions[kind] === session
      && !editorDraftValuesEqual(session.readValues(), submittedValues)) {
    session.baseline = savedBaseline || submittedValues;
    session.lastValues = null;
    persistEditorDraft(kind);
    return false;
  }
  try {
    if (localStorage.getItem(session.key) === submittedRecord) localStorage.removeItem(session.key);
  } catch (_) {}
  if (editorDraftSessions[kind] === session) editorDraftSessions[kind] = null;
  return true;
}

function restoreEditorDraft(kind) {
  const session = editorDraftSessions[kind];
  if (!editorDraftIsCurrent(session) || !session.pending) return;
  const previous = session.pending;
  session.pending = null;
  session.restoring = true;
  session.applyValues(previous.values);
  session.restoring = false;
  session.lastValues = null;
  persistEditorDraft(kind);
  if (!session.storageError) setEditorDraftStatus(kind, '已恢复旧草稿，请核对最新内容后保存。');
}

async function discardEditorDraft(kind) {
  const session = editorDraftSessions[kind];
  if (!editorDraftIsCurrent(session)) return;
  const ok = await showAppConfirm('舍弃未保存的草稿并恢复打开时的内容？', {
    title: '舍弃草稿确认',
    icon: 'fas fa-undo-alt',
    confirmText: '舍弃草稿',
    isDanger: true
  });
  if (!ok) return;
  try {
    localStorage.removeItem(session.key);
  } catch (_) {
    showGlobalToast('无法清除本机草稿，请检查浏览器存储设置。', 'warning');
    return;
  }
  session.pending = null;
  session.restoring = true;
  session.applyValues(session.baseline);
  session.restoring = false;
  session.lastValues = null;
  setEditorDraftStatus(kind, '');
}

function persistAllEditorDrafts() {
  Object.keys(editorDraftSessions).forEach(persistEditorDraft);
}

function closeEditorDraftsForSession() {
  weeklyEditorOpenVersion += 1;
  persistAllEditorDrafts();
  hideDialog('memoModal');
  ['weekly', 'report'].forEach(kind => {
    finishEditorDraft(kind);
    $(kind === 'weekly' ? 'wpSummaryDialog' : 'wpReportDialog')?.close();
  });
}

function initEditorDrafts() {
  ['input', 'change'].forEach(event => {
    $('memoForm')?.addEventListener(event, () => persistEditorDraft('memo'));
    $('wpSummaryDialog')?.addEventListener(event, () => persistEditorDraft('weekly'));
    $('wpReportPreview')?.addEventListener(event, () => persistEditorDraft('report'));
  });
  ['weekly', 'report'].forEach(kind => {
    const dialog = $(kind === 'weekly' ? 'wpSummaryDialog' : 'wpReportDialog');
    dialog?.addEventListener('cancel', () => persistEditorDraft(kind));
    dialog?.addEventListener('close', () => { if (!dialog.open) finishEditorDraft(kind); });
  });
  document.querySelectorAll('[data-editor-draft]').forEach(status => {
    status.querySelector('[data-draft-restore]').addEventListener('click', () => restoreEditorDraft(status.dataset.editorDraft));
    status.querySelector('[data-draft-discard]').addEventListener('click', () => discardEditorDraft(status.dataset.editorDraft));
  });
  window.addEventListener('pagehide', persistAllEditorDrafts);
  window.addEventListener('beforeunload', persistAllEditorDrafts);
  document.addEventListener('visibilitychange', () => { if (document.hidden) persistAllEditorDrafts(); });
}

function showDialog(id, focusId) {
  const dialog = $(id);
  if (!dialog) return;
  if (!dialog.classList.contains('active')) {
    dialogFocusOrigins.set(dialog, document.activeElement);
    dialogOrder.push(id);
    dialog.classList.add('active');
    window.requestAnimationFrame(() => {
      if (!dialog.classList.contains('active')) return;
      const target = (focusId && $(focusId)) || dialog.querySelector(dialogFocusable);
      try {
        target?.focus({ preventScroll: true });
      } catch (e) {
        target?.focus();
      }
    });
  }
}

function waitForWorkspaceStyles() {
  return Promise.all(['tablerStylesheet', 'themeStylesheet'].map((id) => new Promise((resolve) => {
    const link = $(id);
    if (!link || link.dataset.ready || link.sheet) return resolve();
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, 2500);
    link.addEventListener('load', done, { once: true });
    link.addEventListener('error', done, { once: true });
  })));
}

function hideDialog(id) {
  const dialog = $(id);
  if (!dialog?.classList.contains('active')) return;
  if (id === 'memoModal') finishEditorDraft('memo');
  dialog.classList.remove('active');
  const index = dialogOrder.lastIndexOf(id);
  if (index !== -1) dialogOrder.splice(index, 1);
  const origin = dialogFocusOrigins.get(dialog);
  dialogFocusOrigins.delete(dialog);
  // 若仍有父级弹窗处于开启状态，回退聚焦到父级弹窗内元素；若无弹窗，绝不可强行聚焦顶部工具栏按钮导致页面跳滚到最顶部
  const fallback = dialogOrder.length ? $(dialogOrder[dialogOrder.length - 1])?.querySelector(dialogFocusable) : null;
  window.requestAnimationFrame(() => {
    const target = origin?.isConnected ? origin : fallback;
    if (target && typeof target.focus === 'function') {
      try {
        target.focus({ preventScroll: true });
      } catch (e) {
        // 部分旧浏览器不支持 preventScroll，避免报错
      }
    }
  });
}

function handleDialogKeydown(event) {
  const id = dialogOrder[dialogOrder.length - 1];
  const dialog = id && $(id);
  if (!dialog?.classList.contains('active')) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    ({ memoModal: closeMemoModal, functionsModal: closeFunctionsModal,
      dailyDetailModal: closeDailyDetailModal, reminderModal: closeReminderModal,
      dashboardTaskModal: closeDashboardTaskList, avatarProfileModal: closeAvatarProfile,
      appConfirmModal: () => hideAppConfirm(false) })[id]?.();
    return;
  }
  if (event.key !== 'Tab') return;
  const focusable = [...dialog.querySelectorAll(dialogFocusable)].filter((element) => element.getClientRects().length);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
    event.preventDefault();
    first.focus();
  }
}

let appConfirmPromiseResolve = null;
let appConfirmInitialized = false;

function initAppConfirmModal() {
  const modal = $('appConfirmModal');
  const okBtn = $('appConfirmOkBtn');
  if (!okBtn || !modal) return;
  if (appConfirmInitialized) return;
  appConfirmInitialized = true;
  okBtn.addEventListener('click', (e) => {
    e.preventDefault();
    hideAppConfirm('confirm');
  });
  $('appConfirmExtraBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    hideAppConfirm('extra');
  });
  $('appConfirmCancelBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    hideAppConfirm(false);
  });
  $('appConfirmCloseBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    hideAppConfirm(false);
  });
  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      e.preventDefault();
      hideAppConfirm(false);
    }
  });
  modal.addEventListener('cancel', (e) => {
    e.preventDefault();
    hideAppConfirm(false);
  });
}

function hideAppConfirm(result = false) {
  const modal = $('appConfirmModal');
  if (modal) {
    if (typeof modal.close === 'function' && modal.open) {
      try {
        modal.close();
      } catch (e) {
        // 忽略已关闭异常
      }
    }
    if (modal.classList.contains('active')) {
      hideDialog('appConfirmModal');
    }
  }
  if (typeof appConfirmPromiseResolve === 'function') {
    const resolve = appConfirmPromiseResolve;
    appConfirmPromiseResolve = null;
    resolve(result);
  }
}

function showAppConfirm(message, options = {}) {
  const modal = $('appConfirmModal');
  if (!modal) {
    return Promise.resolve(window.confirm(typeof message === 'string' ? message : ''));
  }

  initAppConfirmModal();

  const {
    title = '操作确认',
    icon = 'fas fa-question-circle',
    confirmText = '确定',
    cancelText = '取消',
    extraText = null,
    isDanger = false,
    confirmVariant = null,
    showCancel = true
  } = options;

  const titleEl = $('appConfirmTitleText');
  const iconEl = $('appConfirmIcon');
  const msgEl = $('appConfirmMessage');
  const okBtn = $('appConfirmOkBtn');
  const cancelBtn = $('appConfirmCancelBtn');
  const extraBtn = $('appConfirmExtraBtn');
  const titleWrap = $('appConfirmTitle');

  if (titleEl) titleEl.textContent = title;
  if (iconEl) {
    iconEl.className = icon || 'fas fa-question-circle';
  }
  if (titleWrap) {
    titleWrap.classList.remove('is-danger', 'is-warning', 'is-success');
    if (isDanger || confirmVariant === 'danger') {
      titleWrap.classList.add('is-danger');
    } else if (confirmVariant === 'success') {
      titleWrap.classList.add('is-success');
    } else if (confirmVariant === 'warning') {
      titleWrap.classList.add('is-warning');
    }
  }

  if (msgEl) {
    if (typeof message === 'string') {
      msgEl.textContent = message;
    } else if (message instanceof Node) {
      msgEl.innerHTML = '';
      msgEl.appendChild(message);
    } else {
      msgEl.textContent = String(message || '');
    }
  }

  if (okBtn) {
    okBtn.textContent = confirmText;
    okBtn.className = 'btn';
    if (isDanger || confirmVariant === 'danger') {
      okBtn.classList.add('btn-danger');
    } else if (confirmVariant === 'success') {
      okBtn.classList.add('btn-success');
    } else {
      okBtn.classList.add('btn-primary');
    }
  }

  if (cancelBtn) {
    cancelBtn.textContent = cancelText;
    cancelBtn.hidden = !showCancel;
    cancelBtn.classList.toggle('is-hidden', !showCancel);
    cancelBtn.style.setProperty('display', showCancel ? 'inline-flex' : 'none', 'important');
  }

  if (extraBtn) {
    if (extraText) {
      extraBtn.textContent = extraText;
      extraBtn.hidden = false;
      extraBtn.classList.remove('is-hidden');
      extraBtn.style.setProperty('display', 'inline-flex', 'important');
    } else {
      extraBtn.hidden = true;
      extraBtn.classList.add('is-hidden');
      extraBtn.style.setProperty('display', 'none', 'important');
    }
  }

  if (typeof appConfirmPromiseResolve === 'function') {
    appConfirmPromiseResolve(false);
    appConfirmPromiseResolve = null;
  }

  return new Promise((resolve) => {
    appConfirmPromiseResolve = (res) => {
      // 若没有提供 extraText，'confirm' 直接转为布尔值 true
      if (!extraText && res === 'confirm') {
        resolve(true);
      } else {
        resolve(res);
      }
    };
    if (typeof modal.showModal === 'function' && !modal.open) {
      try {
        modal.showModal();
      } catch (e) {
        console.warn('showModal fallback:', e);
      }
    }
    showDialog('appConfirmModal', 'appConfirmOkBtn');
  });
}

function showAppAlert(message, options = {}) {
  return showAppConfirm(message, {
    title: options.title || '系统提示',
    icon: options.icon || 'fas fa-info-circle',
    confirmText: options.confirmText || '我知道了',
    showCancel: false,
    confirmVariant: options.confirmVariant || 'primary',
    ...options
  });
}

function setOperationFeedback(id, message) {
  const box = $(id);
  if (!box) {
    if (message) alert(message);
    return;
  }
  box.textContent = message;
  box.hidden = !message;
}

const escapeHtml = (value) => String(value ?? '').replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
const randomMemoColor = (excludedColor = '') => {
  const candidates = colors.length > 1 ? colors.filter((color) => color !== excludedColor) : colors;
  return candidates[Math.floor(Math.random() * candidates.length)] || colors[0];
};
const optionHtml = (value, label, selectedValue) => `<option value="${escapeHtml(value)}" ${String(value) === String(selectedValue) ? 'selected' : ''}>${escapeHtml(label)}</option>`;
const formatBytes = (bytes) => {
  const value = Number(bytes || 0);
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = value / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size >= 10 ? size.toFixed(1) : size.toFixed(2)} ${units[index]}`;
};
const formatDuration = (seconds) => {
  const total = Math.max(0, Number(seconds || 0));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days) return `${days}天 ${hours}小时`;
  if (hours) return `${hours}小时 ${minutes}分钟`;
  return `${minutes}分钟`;
};
const opsLevelText = (level) => ({ normal: '正常', warning: '注意', danger: '风险' }[level] || '未知');
const opsLevelClass = (level) => `ops-level-badge ops-level-${level || 'normal'}`;

async function request(path, options = {}) {
  const headers = { ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const response = await fetch(`${apiBase}${path}`, { cache: 'no-store', ...options, headers });
  if (response.status === 304) return { notModified: true, etag: response.headers.get('etag') || '' };
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const errorMsg = data.message || (
      response.status === 502 ? '服务网关异常(502)' :
      response.status === 504 ? '网络请求超时(504)' :
      response.status === 403 ? '没有权限执行此操作(403)' :
      response.status === 404 ? '请求的内容不存在(404)' :
      '网络请求失败'
    );
    const error = new Error(errorMsg);
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return { ...data, etag: response.headers.get('etag') || data.etag || '' };
}

const avatarImageCache = new Map();
const avatarUrlPattern = /^\/api\/avatars\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/;
const avatarDefaultCropZoom = 1.2;
let avatarObserver = null;
let avatarHydrationQueued = false;
let avatarDraft = { file: null, previewUrl: '', crop: null, busy: false, epoch: 0 };

function userAvatarAttributes(user) {
  const url = avatarUrlPattern.test(user?.avatarUrl || '') ? user.avatarUrl : '';
  const initial = (user?.displayName || user?.username || '用').trim().charAt(0);
  return `data-avatar-url="${escapeHtml(url)}" data-avatar-initial="${escapeHtml(initial)}"`;
}

function queueAvatarHydration() {
  if (avatarHydrationQueued || !state.user || !state.token) return;
  avatarHydrationQueued = true;
  queueMicrotask(() => { avatarHydrationQueued = false; hydrateAvatarImages(); });
}

async function cachedAvatarImage(url, sessionVersion) {
  let entry = avatarImageCache.get(url);
  if (entry?.objectUrl) return entry.objectUrl;
  if (entry?.promise) return entry.promise;
  if (entry?.failedAt && Date.now() - entry.failedAt < 10000) return '';
  entry = { controller: new AbortController(), objectUrl: '' };
  avatarImageCache.set(url, entry);
  entry.promise = (async () => {
    try {
      const response = await fetch(url, { headers: { Authorization: `Bearer ${state.token}` }, cache: 'no-store', signal: entry.controller.signal });
      if (!response.ok || !response.headers.get('content-type')?.startsWith('image/webp')) throw new Error('Avatar unavailable');
      const blob = await response.blob();
      if (!isCurrentSession(sessionVersion) || avatarImageCache.get(url) !== entry) return '';
      entry.objectUrl = URL.createObjectURL(blob);
      return entry.objectUrl;
    } catch { entry.failedAt = Date.now(); return ''; }
    finally { entry.promise = null; }
  })();
  return entry.promise;
}

function hydrateAvatarImages() {
  if (!state.user || !state.token) return;
  const sessionVersion = state.sessionVersion;
  document.querySelectorAll('[data-avatar-url]').forEach(async (element) => {
    const url = element.dataset.avatarUrl;
    if (!avatarUrlPattern.test(url)) return;
    const cached = avatarImageCache.get(url)?.objectUrl;
    if (cached && element.querySelector('img')?.getAttribute('src') === cached) return;
    const objectUrl = await cachedAvatarImage(url, sessionVersion);
    if (!objectUrl || !element.isConnected || !isCurrentSession(sessionVersion) || element.dataset.avatarUrl !== url) return;
    if (element.querySelector('img')?.getAttribute('src') === objectUrl) return;
    const image = document.createElement('img');
    image.alt = '';
    image.src = objectUrl;
    image.addEventListener('error', () => {
      if (!element.contains(image) || element.dataset.avatarUrl !== url) return;
      const entry = avatarImageCache.get(url);
      if (entry?.objectUrl === objectUrl) { URL.revokeObjectURL(objectUrl); entry.objectUrl = ''; entry.failedAt = Date.now(); }
      element.textContent = element.dataset.avatarInitial || '用';
    }, { once: true });
    element.replaceChildren(image);
  });
}

function renderCurrentUserAvatar() {
  const avatar = $('sidebarUserAvatar');
  if (!avatar) return;
  avatar.dataset.avatarUrl = avatarUrlPattern.test(state.user?.avatarUrl || '') ? state.user.avatarUrl : '';
  avatar.dataset.avatarInitial = (state.user?.displayName || '用').trim().charAt(0);
  avatar.textContent = avatar.dataset.avatarInitial;
  queueAvatarHydration();
}

function clearAvatarSession() {
  avatarImageCache.forEach((entry) => { entry.controller?.abort(); if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl); });
  avatarImageCache.clear();
  document.querySelectorAll('[data-avatar-url]').forEach((element) => {
    element.textContent = element.dataset.avatarInitial || '用';
    element.removeAttribute('data-avatar-url');
  });
  avatarDraft.controller?.abort();
  avatarDraft.busy = false;
  closeAvatarProfile();
}

function avatarProfileFeedback(message, isError = false) {
  const box = $('avatarProfileFeedback');
  if (!box) return;
  box.textContent = message;
  box.classList.toggle('is-error', isError);
}

function setAvatarProfileBusy(busy) {
  avatarDraft.busy = busy;
  ['avatarFileInput', 'chooseAvatarFile', 'saveAvatarProfile', 'resetAvatarProfile', 'closeAvatarProfile', 'cancelAvatarProfile', 'avatarCropZoom', 'centerAvatarCrop'].forEach((id) => { if ($(id)) $(id).disabled = busy; });
  $('avatarCropCanvas').setAttribute('aria-disabled', String(busy));
  $('saveAvatarProfile').disabled = busy || !avatarDraft.file;
  $('resetAvatarProfile').disabled = busy || !state.user?.avatarUrl;
  $('saveAvatarProfile').textContent = busy ? '正在保存…' : '保存头像';
}

function renderAvatarProfilePreview() {
  const preview = $('avatarProfilePreview');
  const hasCrop = Boolean(avatarDraft.file && avatarDraft.crop);
  preview.hidden = hasCrop;
  $('avatarCropEditor').hidden = !hasCrop;
  preview.replaceChildren();
  preview.dataset.avatarInitial = (state.user?.displayName || '用').trim().charAt(0);
  preview.textContent = preview.dataset.avatarInitial;
  preview.dataset.avatarUrl = hasCrop ? '' : (state.user?.avatarUrl || '');
  if (hasCrop) drawAvatarCrop();
  else queueAvatarHydration();
}

function avatarCropRectangle() {
  const crop = avatarDraft.crop;
  if (!crop) return null;
  const size = Math.max(1, Math.floor(Math.min(crop.width, crop.height) / crop.zoom));
  crop.centerX = Math.max(size / 2, Math.min(crop.width - size / 2, crop.centerX));
  crop.centerY = Math.max(size / 2, Math.min(crop.height - size / 2, crop.centerY));
  return { left: Math.round(crop.centerX - size / 2), top: Math.round(crop.centerY - size / 2), size };
}

function drawAvatarCrop() {
  const crop = avatarDraft.crop, rect = avatarCropRectangle();
  if (!crop || !rect) return;
  const canvas = $('avatarCropCanvas'), ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(crop.image, rect.left, rect.top, rect.size, rect.size, 0, 0, canvas.width, canvas.height);
  $('avatarCropZoom').value = String(crop.zoom);
  $('avatarCropZoomValue').textContent = `${crop.zoom.toFixed(1)}×`;
  const lockedX = rect.size === crop.width, lockedY = rect.size === crop.height;
  const hint = !lockedX && !lockedY ? '拖动图片调整位置，圆圈内为头像显示区域'
    : rect.size === 1 ? '图片像素过小，可更换更清晰的图片。'
    : lockedX && lockedY ? '图片已铺满取景框，放大一点即可上下左右拖动。'
    : lockedX ? '图片宽度已贴边，放大一点即可左右拖动。'
    : '图片高度已贴边，放大一点即可上下拖动。';
  if ($('avatarCropHint').textContent !== hint) $('avatarCropHint').textContent = hint;
}

function endAvatarCropDrag() {
  const canvas = $('avatarCropCanvas'), drag = avatarDraft.crop?.drag;
  if (drag && canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id);
  if (avatarDraft.crop) avatarDraft.crop.drag = null;
  canvas.classList.remove('is-dragging');
}

function resetAvatarCrop() {
  if (!avatarDraft.crop || avatarDraft.busy) return;
  endAvatarCropDrag();
  const crop = avatarDraft.crop;
  crop.zoom = avatarDefaultCropZoom; crop.centerX = crop.width / 2; crop.centerY = crop.height / 2;
  drawAvatarCrop();
}

function discardAvatarDraftImage() {
  endAvatarCropDrag();
  const canvas = $('avatarCropCanvas');
  canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
  if (avatarDraft.previewUrl) URL.revokeObjectURL(avatarDraft.previewUrl);
  avatarDraft.previewUrl = ''; avatarDraft.file = null; avatarDraft.crop = null;
  avatarDraft.epoch += 1;
}

function openAvatarProfile() {
  if (!state.user || !state.token || avatarDraft.busy) return;
  closeAvatarProfile();
  avatarDraft.epoch += 1;
  $('avatarProfileName').textContent = state.user.displayName || state.user.username;
  $('avatarFileInput').value = '';
  avatarProfileFeedback('选择图片后可拖动、缩放，调整好取景再保存。');
  renderAvatarProfilePreview();
  setAvatarProfileBusy(false);
  showDialog('avatarProfileModal', 'chooseAvatarFile');
}

function closeAvatarProfile() {
  if (avatarDraft.busy) return;
  discardAvatarDraftImage();
  avatarDraft = { file: null, previewUrl: '', crop: null, busy: false, epoch: avatarDraft.epoch };
  hideDialog('avatarProfileModal');
}

async function chooseAvatarPreview() {
  if (avatarDraft.busy) return;
  const file = $('avatarFileInput').files?.[0];
  if (!file) return;
  discardAvatarDraftImage();
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
    renderAvatarProfilePreview(); setAvatarProfileBusy(false);
    avatarProfileFeedback('请选择不超过 5 MB 的 JPG、PNG 或 WebP 图片。', true); $('avatarFileInput').value = ''; return;
  }
  avatarDraft.previewUrl = URL.createObjectURL(file);
  const epoch = avatarDraft.epoch;
  renderAvatarProfilePreview();
  setAvatarProfileBusy(false);
  avatarProfileFeedback('正在读取图片…');
  try {
    const image = new Image();
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = avatarDraft.previewUrl; });
    if (epoch !== avatarDraft.epoch) return;
    if (!image.naturalWidth || image.naturalWidth * image.naturalHeight > 25000000) throw new Error('Image too large');
    avatarDraft.file = file;
    avatarDraft.crop = { image, width: image.naturalWidth, height: image.naturalHeight, centerX: image.naturalWidth / 2, centerY: image.naturalHeight / 2, zoom: avatarDefaultCropZoom, drag: null };
    renderAvatarProfilePreview();
    avatarProfileFeedback('保存后会使用当前取景。');
  } catch {
    if (epoch !== avatarDraft.epoch) return;
    discardAvatarDraftImage();
    renderAvatarProfilePreview(); avatarProfileFeedback('图片无法读取，请更换图片（不超过 2500 万像素）。', true);
    $('avatarFileInput').value = '';
    setAvatarProfileBusy(false);
  }
  if (epoch === avatarDraft.epoch) setAvatarProfileBusy(false);
}

async function saveAvatarProfile(reset = false) {
  if (avatarDraft.busy || !state.user || !state.token || (!reset && !avatarDraft.file)) return;
  const sessionVersion = state.sessionVersion;
  const controller = new AbortController();
  avatarDraft.controller = controller;
  setAvatarProfileBusy(true);
  avatarProfileFeedback(reset ? '正在恢复默认头像…' : '正在上传头像…');
  try {
    const body = reset ? undefined : new FormData();
    if (body) {
      body.append('avatar', avatarDraft.file);
      body.append('crop', JSON.stringify(avatarCropRectangle()));
    }
    const data = await request('/users/me/avatar', { method: reset ? 'DELETE' : 'POST', body, signal: controller.signal });
    if (!isCurrentSession(sessionVersion)) return;
    const previous = state.user.avatarUrl;
    state.user = { ...state.user, ...data.user };
    state.users = state.users.map((user) => Number(user.id) === Number(state.user.id) ? { ...user, ...data.user } : user);
    const oldImage = avatarImageCache.get(previous);
    if (oldImage?.objectUrl) URL.revokeObjectURL(oldImage.objectUrl);
    oldImage?.controller?.abort(); avatarImageCache.delete(previous);
    renderCurrentUserAvatar();
    renderCustomMemberOptions();
    refreshMemoViews();
    avatarDraft.busy = false;
    closeAvatarProfile();
    showGlobalToast(reset ? '已恢复默认头像' : '头像已更新', 'success');
  } catch (error) {
    if (isCurrentSession(sessionVersion)) avatarProfileFeedback(error.message || '头像保存失败，请重试', true);
  } finally {
    if (isCurrentSession(sessionVersion)) setAvatarProfileBusy(false);
  }
}

function bindAvatarProfileUi() {
  if ($('sidebarUserAvatar').dataset.profileBound) return;
  $('sidebarUserAvatar').dataset.profileBound = 'true';
  $('sidebarUserAvatar').addEventListener('click', openAvatarProfile);
  $('chooseAvatarFile').addEventListener('click', () => $('avatarFileInput').click());
  $('avatarFileInput').addEventListener('change', chooseAvatarPreview);
  $('saveAvatarProfile').addEventListener('click', () => saveAvatarProfile(false));
  $('resetAvatarProfile').addEventListener('click', () => saveAvatarProfile(true));
  $('centerAvatarCrop').addEventListener('click', resetAvatarCrop);
  $('avatarCropZoom').addEventListener('input', (event) => {
    if (!avatarDraft.crop || avatarDraft.busy) return;
    endAvatarCropDrag();
    avatarDraft.crop.zoom = Math.max(1, Math.min(4, Number(event.target.value) || 1));
    drawAvatarCrop();
  });
  const cropCanvas = $('avatarCropCanvas');
  cropCanvas.addEventListener('pointerdown', (event) => {
    if (!avatarDraft.crop || avatarDraft.busy || event.button !== 0 || avatarDraft.crop.drag) return;
    event.preventDefault(); cropCanvas.focus({ preventScroll: true });
    const rect = avatarCropRectangle(), crop = avatarDraft.crop;
    crop.drag = { id: event.pointerId, x: event.clientX, y: event.clientY, size: rect.size };
    cropCanvas.setPointerCapture(event.pointerId); cropCanvas.classList.add('is-dragging');
  });
  cropCanvas.addEventListener('pointermove', (event) => {
    const crop = avatarDraft.crop, drag = crop?.drag;
    if (!drag || drag.id !== event.pointerId || avatarDraft.busy) return;
    const bounds = cropCanvas.getBoundingClientRect();
    crop.centerX -= (event.clientX - drag.x) * drag.size / bounds.width;
    crop.centerY -= (event.clientY - drag.y) * drag.size / bounds.height;
    drag.x = event.clientX; drag.y = event.clientY;
    drawAvatarCrop();
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(type => cropCanvas.addEventListener(type, (event) => { if (avatarDraft.crop?.drag?.id === event.pointerId) endAvatarCropDrag(); }));
  cropCanvas.addEventListener('keydown', (event) => {
    const crop = avatarDraft.crop;
    if (!crop || avatarDraft.busy || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const step = Math.max(1, Math.round(avatarCropRectangle().size * (event.shiftKey ? 0.1 : 0.02)));
    crop.centerX += event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    crop.centerY += event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    drawAvatarCrop();
  });
  ['closeAvatarProfile', 'cancelAvatarProfile'].forEach((id) => $(id).addEventListener('click', closeAvatarProfile));
  $('avatarProfileModal').addEventListener('click', (event) => { if (event.target.id === 'avatarProfileModal') closeAvatarProfile(); });
  avatarObserver = new MutationObserver(queueAvatarHydration);
  avatarObserver.observe(document.body, { childList: true, subtree: true });
}

function readSavedLogin() {
  try {
    const saved = JSON.parse(localStorage.getItem(savedLoginKey) || '{}');
    return saved && typeof saved.username === 'string' && typeof saved.password === 'string' ? saved : {};
  } catch (error) {
    return {};
  }
}

function readSavedLoginAccounts() {
  let accounts = [];
  try {
    const stored = JSON.parse(localStorage.getItem(savedLoginAccountsKey) || '[]');
    if (Array.isArray(stored)) accounts = stored;
  } catch (error) { /* 兼容旧版单账号保存 */ }
  const legacy = readSavedLogin();
  if (legacy.username) accounts.push(legacy);
  const names = new Set();
  return accounts.filter((account) => {
    if (!account || typeof account.username !== 'string' || !account.username.trim() || typeof account.password !== 'string' || names.has(account.username)) return false;
    names.add(account.username);
    return true;
  }).map(({username, password}) => ({username, password})).slice(0, 10);
}

function forgetSavedLoginAccount(username) {
  const accounts = readSavedLoginAccounts().filter((account) => account.username !== username);
  localStorage.setItem(savedLoginAccountsKey, JSON.stringify(accounts));
  if (readSavedLogin().username === username) localStorage.removeItem(savedLoginKey);
}

function updateSavedLogin(username, password, remember = Boolean($('serverRememberLogin')?.checked)) {
  const accounts = readSavedLoginAccounts().filter((account) => account.username !== username);
  if (remember) accounts.unshift({username, password});
  localStorage.setItem(savedLoginAccountsKey, JSON.stringify(accounts.slice(0, 10)));
  if (remember) {
    localStorage.setItem(savedLoginKey, JSON.stringify({ username, password }));
    return;
  }
  localStorage.removeItem(savedLoginKey);
}

function readLoginHistory() {
  let history = [];
  try {
    const stored = JSON.parse(localStorage.getItem(loginHistoryKey) || '[]');
    if (Array.isArray(stored)) history = stored;
  } catch (error) { /* 损坏的历史记录不影响登录 */ }
  const savedUsername = readSavedLogin()?.username;
  if (typeof savedUsername === 'string') history.push(savedUsername);
  return [...new Set(history.filter((name) => typeof name === 'string').map((name) => name.trim()).filter(Boolean))].slice(0, 10);
}

function rememberLoginAccount(username) {
  const history = [username, ...readLoginHistory().filter((name) => name !== username)].slice(0, 10);
  try {
    localStorage.setItem(loginHistoryKey, JSON.stringify(history));
    const accounts = readSavedLoginAccounts().filter((account) => history.includes(account.username));
    localStorage.setItem(savedLoginAccountsKey, JSON.stringify(accounts));
  } catch (error) { /* 存储不可用时仍可登录 */ }
}

function renderLoginHistory() {
  const list = $('serverLoginHistoryList');
  if (!list) return;
  const history = readLoginHistory();
  list.innerHTML = history.length ? history.map((name, index) => `
    <div class="server-history-row">
      <button type="button" class="server-history-account" data-history-select="${index}" title="${escapeHtml(name)}"><i class="fas fa-user" aria-hidden="true"></i><span>${escapeHtml(name)}</span></button>
      <button type="button" class="server-history-remove" data-history-remove="${index}" aria-label="删除历史账号 ${escapeHtml(name)}" title="删除这条历史记录"><i class="fas fa-times" aria-hidden="true"></i></button>
    </div>`).join('') : '<div class="server-history-empty">暂无历史账号，登录成功后自动记录</div>';
}

function setupLoginHistory() {
  const dropdown = $('serverLoginHistory');
  const list = $('serverLoginHistoryList');
  const toggle = dropdown.querySelector('summary');
  toggle.addEventListener('click', (event) => {
    if ($('serverLoginButton').disabled) event.preventDefault();
    else renderLoginHistory();
  });
  list.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    const history = readLoginHistory();
    if (button.hasAttribute('data-history-select')) {
      const username = history[Number(button.dataset.historySelect)];
      if (!username) return;
      const savedLogin = readSavedLoginAccounts().find((account) => account.username === username);
      const hasSavedPassword = Boolean(savedLogin);
      $('serverLoginUser').value = username;
      $('serverLoginPass').value = hasSavedPassword ? savedLogin.password : '';
      $('serverRememberLogin').checked = hasSavedPassword;
      dropdown.open = false;
      $('serverLoginPass').focus();
    } else if (button.hasAttribute('data-history-remove')) {
      const index = Number(button.dataset.historyRemove);
      const username = history[index];
      if (!username) return;
      try {
        forgetSavedLoginAccount(username);
        localStorage.setItem(loginHistoryKey, JSON.stringify(history.filter((name) => name !== username)));
      } catch (error) { return; }
      if ($('serverLoginUser').value.trim() === username) {
        $('serverLoginPass').value = '';
        $('serverRememberLogin').checked = false;
      }
      renderLoginHistory();
      const rows = list.querySelectorAll('.server-history-account');
      (rows[Math.min(index, rows.length - 1)] || toggle).focus();
    }
  });
  dropdown.addEventListener('keydown', (event) => {
    if ($('serverLoginButton').disabled) return;
    if (event.key === 'Escape') {
      dropdown.open = false;
      toggle.focus();
      event.preventDefault();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!dropdown.open) { renderLoginHistory(); dropdown.open = true; }
      const buttons = [...list.querySelectorAll('.server-history-account')];
      const index = buttons.indexOf(document.activeElement);
      const next = event.key === 'ArrowDown' ? (index + 1) % buttons.length : (index <= 0 ? buttons.length - 1 : index - 1);
      buttons[next]?.focus();
    }
  });
  document.addEventListener('click', (event) => {
    if (!dropdown.contains(event.target)) dropdown.open = false;
  });
  document.addEventListener('focusin', (event) => {
    if (!dropdown.contains(event.target)) dropdown.open = false;
  });
}

function activateAuthPanel(panel) {
  if ($('serverLoginHistory')) $('serverLoginHistory').open = false;
  const activePanel = panel === 'register' || panel === 'password' ? panel : 'login';
  $('serverLoginPanel')?.classList.toggle('active', activePanel === 'login');
  $('serverRegisterPanel')?.classList.toggle('active', activePanel === 'register');
  $('serverPasswordPanel')?.classList.toggle('active', activePanel === 'password');
  $('serverLoginTab')?.classList.toggle('active', activePanel === 'login');
  $('serverRegisterTab')?.classList.toggle('active', activePanel === 'register');
  $('serverPasswordTab')?.classList.toggle('active', activePanel === 'password');
  if ($('serverLoginError')) {
    $('serverLoginError').textContent = '';
    $('serverLoginError').style.display = 'none';
  }
  const title = $('serverAuthTitle');
  const subtitle = $('serverAuthSubtitle');
  if (title && subtitle) {
    if (activePanel === 'login') {
      title.textContent = '欢迎回来';
      subtitle.textContent = '请登录您的工作账号，查看排期与备忘录';
    } else if (activePanel === 'register') {
      title.textContent = '新成员注册';
      subtitle.textContent = '填写基本信息，加入研发部团队工作日历';
    } else if (activePanel === 'password') {
      title.textContent = '安全中心';
      subtitle.textContent = '定期更换密码，保障个人工作备忘数据安全';
    }
  }
}

function setupPasswordEyeToggle(inputId, eyeBtnId) {
  const input = $(inputId);
  const btn = $(eyeBtnId);
  if (!input || !btn) return;
  btn.addEventListener('click', () => {
    const isPassword = input.type === 'password';
    input.type = isPassword ? 'text' : 'password';
    btn.textContent = isPassword ? '🙈' : '👁️';
  });
}

function showLoginOverlay(message = '') {
  let overlay = $('serverLoginOverlay');
  if (!overlay) {
    const savedLogin = readSavedLogin();
    overlay = document.createElement('div');
    overlay.id = 'serverLoginOverlay';
    overlay.innerHTML = `
      <div class="login-corner-bar">
        <button type="button" class="login-theme-toggle" id="loginThemeToggle" title="切换模式：浅色 / 深色 / 跟随系统">
          <i class="${themeToggleIconClass(state.themePreference, state.themeMode)}"></i>
          <span class="login-theme-label">${themeToggleLabelText(state.themePreference)}</span>
        </button>
      </div>

      <div class="server-login-container">
        <!-- 左侧：品牌与特性展示区 -->
        <div class="server-login-brand">
          <div class="server-brand-top">
            <div class="server-brand-logo-row">
              <div class="server-brand-logo-icon">📅</div>
              <div>
                <div class="server-brand-title-wrap">
                  <span class="server-brand-app-name">智能工作日历</span>
                  <span class="server-brand-badge">Server</span>
                </div>
                <div class="server-brand-dept">团队协作与研发工作台</div>
              </div>
            </div>
            
            <div class="server-brand-hero">
              <div class="server-status-pill">
                <span class="server-status-dot"></span>
                研发服务器已就绪
              </div>
              <h2 class="server-brand-heading">清晰可视每一个研发排期与备忘</h2>
              <p class="server-brand-desc">告别单机本地存储风险，团队任务同步流转、多月份全景穿透、研发进度大屏尽在掌握。</p>
            </div>
          </div>

          <!-- 中部微型卡片预览 -->
          <div class="server-brand-preview-card">
            <div class="server-preview-head">
              <span class="server-preview-title"><span class="server-preview-indicator"></span>9月研发重点跟进</span>
              <span class="server-preview-tag">进行中</span>
            </div>
            <div class="server-preview-list">
              <div class="server-preview-row"><span>✓ SolidWorks 零件结构优化</span><span class="server-preview-sub">已完成</span></div>
              <div class="server-preview-row"><span>⏳ PCB 驱动电路耐压测试</span><span class="server-preview-alert">今日截止</span></div>
            </div>
            <div class="server-preview-foot">
              <span>研发团队完成率</span>
              <strong>78.5%</strong>
            </div>
          </div>

          <!-- 底部保障声明 -->
          <div class="server-brand-footer">
            <span>PostgreSQL 集中化持久存储</span>
            <span>企业级加密保护</span>
          </div>
        </div>

        <!-- 右侧：表单操作区 -->
        <div class="server-login-form-area">
          <div class="server-form-header">
            <span class="server-form-ver">智能网页工作日历备忘录 · v2.0</span>
            <span class="server-online-badge"><span class="server-online-dot"></span>在线 (8090)</span>
          </div>

          <div class="server-form-wrapper">
            <div class="server-auth-header-text">
              <h2 id="serverAuthTitle">欢迎回来</h2>
              <p id="serverAuthSubtitle">请登录您的工作账号，查看排期与备忘录</p>
            </div>

            <div class="server-auth-tabs">
              <button class="active" id="serverLoginTab" type="button">账号登录</button>
              <button id="serverRegisterTab" type="button">新成员注册</button>
              <button id="serverPasswordTab" type="button">修改密码</button>
            </div>

            <!-- 1. 登录面板 -->
            <form class="server-auth-panel active" id="serverLoginPanel" onsubmit="return false">
              <div class="server-form-field">
                <label for="serverLoginUser">用户名 / 真实姓名</label>
                <div class="server-input-box">
                  <span class="server-input-icon">👤</span>
                  <input id="serverLoginUser" value="${escapeHtml(savedLogin.username || '')}" autocomplete="username" placeholder="请输入您的姓名或工号">
                  <details id="serverLoginHistory" class="server-login-history">
                    <summary aria-label="历史登录账号" title="选择历史登录账号"><i class="fas fa-chevron-down" aria-hidden="true"></i></summary>
                    <div class="server-history-menu" role="group" aria-label="历史登录账号">
                      <div class="server-history-heading">最近登录</div>
                      <div id="serverLoginHistoryList"></div>
                    </div>
                  </details>
                </div>
              </div>

              <div class="server-form-field">
                <div class="server-label-row">
                  <label>登录密码</label>
                  <button type="button" class="server-link-btn" id="serverForgotPwd">忘记密码?</button>
                </div>
                <div class="server-input-box">
                  <span class="server-input-icon">🔒</span>
                  <input id="serverLoginPass" value="${escapeHtml(savedLogin.password || '')}" type="password" autocomplete="current-password" placeholder="请输入密码">
                  <button type="button" class="server-eye-btn" id="serverLoginPassEye" title="显示/隐藏密码">👁️</button>
                </div>
              </div>

              <label class="server-remember-row">
                <input id="serverRememberLogin" type="checkbox" ${savedLogin.username ? 'checked' : ''}>
                <span>在此设备上保存账号密码</span>
              </label>

              <button id="serverLoginButton" type="button">登 录 工 作 台</button>
            </form>

            <!-- 2. 注册面板 -->
            <form class="server-auth-panel" id="serverRegisterPanel" autocomplete="off" onsubmit="return false">
              <div class="server-form-field">
                <label>真实姓名 <span class="req-star">*</span></label>
                <div class="server-input-box">
                  <span class="server-input-icon">👤</span>
                  <input id="serverRegisterName" autocomplete="name" placeholder="请输入真实姓名，例如：张伟">
                </div>
              </div>

              <div class="server-form-field">
                <label>初始密码 (至少 4 位) <span class="req-star">*</span></label>
                <div class="server-input-box">
                  <span class="server-input-icon">🔒</span>
                  <input id="serverRegisterPass" type="password" autocomplete="new-password" placeholder="至少 4 位">
                  <button type="button" class="server-eye-btn" id="serverRegisterPassEye" title="显示/隐藏密码">👁️</button>
                </div>
              </div>

              <div class="server-form-field">
                <label>所属岗位 <span class="req-star">*</span></label>
                <div class="server-select-box">
                  <select id="serverRegisterRole">
                    ${jobTitles.map((title) => `<option value="${escapeHtml(title)}">${escapeHtml(title)}</option>`).join('')}
                  </select>
                </div>
                <div class="server-hint-text">💡 注册后默认按岗位自动归入对应小组，拥有个人独立日历权限。</div>
              </div>

              <button id="serverRegisterButton" type="button" class="btn-register-action">注册并进入工作台</button>
            </form>

            <!-- 3. 修改密码面板 -->
            <form class="server-auth-panel" id="serverPasswordPanel" autocomplete="off" onsubmit="return false">
              <div class="server-form-field">
                <label>用户名 / 真实姓名</label>
                <div class="server-input-box">
                  <span class="server-input-icon">👤</span>
                  <input id="serverPasswordUser" autocomplete="username" placeholder="请输入用户名">
                </div>
              </div>

              <div class="server-form-field">
                <label>原密码</label>
                <div class="server-input-box">
                  <span class="server-input-icon">🔒</span>
                  <input id="serverOldPassword" type="password" autocomplete="current-password" placeholder="请输入原密码">
                </div>
              </div>

              <div class="server-form-field">
                <label>新密码 (至少 4 位)</label>
                <div class="server-input-box">
                  <span class="server-input-icon">🔑</span>
                  <input id="serverNewPassword" type="password" autocomplete="new-password" placeholder="至少 4 位新密码">
                  <button type="button" class="server-eye-btn" id="serverNewPasswordEye" title="显示/隐藏密码">👁️</button>
                </div>
              </div>

              <div class="server-form-field">
                <label>确认新密码</label>
                <div class="server-input-box">
                  <span class="server-input-icon">🔑</span>
                  <input id="serverConfirmPassword" type="password" autocomplete="new-password" placeholder="再次输入新密码">
                </div>
              </div>

              <button id="serverChangePasswordButton" type="button">确认修改密码</button>
            </form>

            <div id="serverLoginError" class="server-login-error"></div>
          </div>

          <div class="server-form-footer">
            <span>© 2026 智能工作日历备忘录系统</span>
            <span>建议使用 Chrome / Edge 访问</span>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    setupLoginHistory();
    $('serverLoginButton').addEventListener('click', login);
    $('serverRegisterButton').addEventListener('click', registerAccount);
    $('serverChangePasswordButton').addEventListener('click', changePasswordFromLogin);
    $('serverLoginTab').addEventListener('click', () => activateAuthPanel('login'));
    $('serverRegisterTab').addEventListener('click', () => activateAuthPanel('register'));
    $('serverPasswordTab').addEventListener('click', () => activateAuthPanel('password'));
    $('serverForgotPwd')?.addEventListener('click', () => activateAuthPanel('password'));
    $('serverLoginPass').addEventListener('keydown', (event) => { if (event.key === 'Enter') login(); });
    $('serverRegisterPass').addEventListener('keydown', (event) => { if (event.key === 'Enter') registerAccount(); });
    $('serverConfirmPassword').addEventListener('keydown', (event) => { if (event.key === 'Enter') changePasswordFromLogin(); });

    setupPasswordEyeToggle('serverLoginPass', 'serverLoginPassEye');
    setupPasswordEyeToggle('serverRegisterPass', 'serverRegisterPassEye');
    setupPasswordEyeToggle('serverNewPassword', 'serverNewPasswordEye');
  }
  if ($('serverLoginError')) {
    $('serverLoginError').textContent = message;
    $('serverLoginError').style.display = message ? 'block' : 'none';
  }
  overlay.style.display = 'flex';
  renderLoginHistory();
  const sessionOverlay = $('serverSessionOverlay');
  if (sessionOverlay) {
    sessionOverlay.style.display = 'none';
    sessionOverlay.removeAttribute('data-early');
  }
}

function hideLoginOverlay() {
  if ($('serverLoginHistory')) $('serverLoginHistory').open = false;
  const overlay = $('serverLoginOverlay');
  if (overlay) overlay.style.display = 'none';
}

let sessionProgressValue = 0;
let sessionProgressTimer = null;

function ensureSessionOverlay() {
  let overlay = $('serverSessionOverlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'serverSessionOverlay';
    overlay.innerHTML = `
    <div class="server-session-card" role="status" aria-live="polite">
      <div class="server-session-spinner-wrap" id="serverSessionSpinnerWrap">
        <div class="server-session-spinner" id="serverSessionSpinner" aria-hidden="true"></div>
        <div class="server-session-percent" id="serverSessionPercent">···</div>
      </div>
      <h2 id="serverSessionTitle">正在加载日历</h2>
      <div class="server-session-progress" id="serverSessionProgress" aria-hidden="true">
        <div class="server-session-progress-fill" id="serverSessionProgressFill" style="width: 0%;"></div>
      </div>
      <p id="serverSessionMessage">正在读取日历数据，请稍候…</p>
      <div class="server-session-actions">
        <button id="serverSessionRetry" type="button" hidden>重新加载日历</button>
        <button id="serverSessionLogout" type="button" hidden>退出登录</button>
      </div>
    </div>
    `;
    document.body.appendChild(overlay);
  }
  if (!overlay.dataset.bound) {
    $('serverSessionRetry')?.addEventListener('click', retryAppStart);
    $('serverSessionLogout')?.addEventListener('click', logout);
    overlay.dataset.bound = 'true';
  }
  return overlay;
}

function resetSessionProgress() {
  if (sessionProgressTimer) {
    clearInterval(sessionProgressTimer);
    sessionProgressTimer = null;
  }
  sessionProgressValue = 0;
  $('serverSessionOverlay')?.setAttribute('data-loading', '');
  const percentEl = $('serverSessionPercent');
  const fillEl = $('serverSessionProgressFill');
  const msgEl = $('serverSessionMessage');
  if (fillEl) {
    // 禁用过渡动画瞬间归零，强制重绘，杜绝任何“从100%往回滑退”的倒退视觉
    fillEl.style.transition = 'none';
    fillEl.style.width = '0%';
    void fillEl.offsetWidth; // 触发 reflow
    fillEl.style.transition = '';
  }
  if (percentEl) percentEl.textContent = '···';
  if (msgEl) msgEl.textContent = '正在准备工作台…';
}

function updateSessionProgress(targetPercent = 0, message = '') {
  const clamped = Math.max(0, Math.min(100, Math.round(targetPercent)));
  const percentEl = $('serverSessionPercent');
  const fillEl = $('serverSessionProgressFill');
  const msgEl = $('serverSessionMessage');
  const progEl = $('serverSessionProgress');
  const spinnerWrap = $('serverSessionSpinnerWrap');

  if (progEl) progEl.hidden = false;
  if (spinnerWrap) spinnerWrap.hidden = false;

  if (message && msgEl) {
    msgEl.textContent = message;
  }

  if (clamped > 0) $('serverSessionOverlay')?.removeAttribute('data-loading');

  // 单调递增保护：加载流程中进度条只能向前走，绝不允许倒退！
  if (clamped < sessionProgressValue && targetPercent !== 0) {
    return;
  }

  if (sessionProgressTimer) {
    clearInterval(sessionProgressTimer);
    sessionProgressTimer = null;
  }

  const start = sessionProgressValue;
  const delta = clamped - start;
  if (delta === 0) {
    if (percentEl) percentEl.textContent = `${clamped}%`;
    if (fillEl) fillEl.style.width = `${clamped}%`;
    return;
  }

  // 进度条宽度由 CSS transition 负责单向平滑向前推
  if (fillEl) fillEl.style.width = `${clamped}%`;

  // 数字百分比由轻量定时器平滑递增
  const steps = 8;
  let currentStep = 0;
  sessionProgressTimer = setInterval(() => {
    currentStep++;
    const factor = currentStep / steps;
    const val = Math.round(start + delta * factor);
    sessionProgressValue = val;
    if (percentEl) percentEl.textContent = `${val}%`;
    if (currentStep >= steps) {
      clearInterval(sessionProgressTimer);
      sessionProgressTimer = null;
      sessionProgressValue = clamped;
      if (percentEl) percentEl.textContent = `${clamped}%`;
    }
  }, 20);
}

function showSessionOverlay(message = '正在读取日历数据，请稍候…', { error = false, percent = null } = {}) {
  const overlay = ensureSessionOverlay();
  const title = $('serverSessionTitle');
  const spinnerWrap = $('serverSessionSpinnerWrap');
  const progress = $('serverSessionProgress');
  const retryBtn = $('serverSessionRetry');
  const logoutBtn = $('serverSessionLogout');
  const msgEl = $('serverSessionMessage');

  if (title) title.textContent = error ? '日历加载失败' : '正在加载日历';
  if (msgEl) msgEl.textContent = message;

  if (spinnerWrap) spinnerWrap.hidden = error;
  if (progress) progress.hidden = error;
  if (retryBtn) retryBtn.hidden = !error;
  if (logoutBtn) logoutBtn.hidden = !error;

  if (!error) {
    const isNewOpen = overlay.style.display !== 'flex';
    if (isNewOpen) {
      resetSessionProgress();
    }
    const target = typeof percent === 'number' ? percent : Math.max(sessionProgressValue, 12);
    updateSessionProgress(target, message);
  }

  overlay.style.display = 'flex';
  if (!['tablerStylesheet', 'themeStylesheet'].every((id) => $(id)?.dataset.ready)) {
    overlay.setAttribute('data-early', '');
  }
}

function hideSessionOverlay() {
  const overlay = $('serverSessionOverlay');
  if (overlay) {
    overlay.style.display = 'none';
    overlay.removeAttribute('data-early');
  }
  resetSessionProgress();
}

/* ========================================================
   现代定制化下拉选择器逻辑 (Custom Modern SaaS Dropdowns)
   ======================================================== */
function closeAllCustomDropdowns() {
  document.querySelectorAll('.custom-dropdown').forEach((dropdown) => {
    const btn = dropdown.querySelector('.custom-dropdown-btn');
    const menu = dropdown.querySelector('.custom-dropdown-menu');
    if (menu) menu.hidden = true;
    if (btn) {
      btn.classList.remove('active');
      btn.setAttribute('aria-expanded', 'false');
    }
  });
}

function renderCustomMemberOptions() {
  const memberList = $('customMemberList');
  const memberText = $('customMemberText');
  const memberBtn = $('customMemberBtn');
  if (!memberList || !memberText) return;

  const currentVal = String(state.selectedUserId || 'all');
  let selectedName = currentVal === 'all' ? '全部成员' : '';

  const items = [];
  if (canManageWorkspace()) {
    const isSelected = currentVal === 'all';
    if (isSelected) selectedName = '全部成员';
    items.push(`
      <div class="custom-dropdown-item ${isSelected ? 'selected' : ''}" data-value="all" role="option" aria-selected="${isSelected}">
        <div class="item-main">
          <span class="item-avatar all"><i class="fas fa-users"></i></span>
          <span class="item-name">全部成员</span>
        </div>
        <span class="item-badge">全员</span>
        ${isSelected ? '<i class="fas fa-check item-check"></i>' : ''}
      </div>
    `);
  }

  (state.users || []).forEach((user) => {
    const userId = String(user.id);
    const isSelected = currentVal === userId;
    const displayName = user.displayName || user.username || `用户${user.id}`;
    const roleText = displayUserRole(user);
    const initial = (displayName.charAt(0) || 'U').toUpperCase();

    if (isSelected) {
      selectedName = displayName;
    }

    items.push(`
      <div class="custom-dropdown-item ${isSelected ? 'selected' : ''}" data-value="${escapeHtml(userId)}" role="option" aria-selected="${isSelected}">
        <div class="item-main">
          <span class="item-avatar" ${userAvatarAttributes(user)}>${escapeHtml(initial)}</span>
          <span class="item-name">${escapeHtml(displayName)}</span>
        </div>
        <span class="item-badge">${escapeHtml(roleText)}</span>
        ${isSelected ? '<i class="fas fa-check item-check"></i>' : ''}
      </div>
    `);
  });

  if (!selectedName && currentVal !== 'all') {
    const fallbackUser = (state.memos || []).find((m) => String(m.ownerId) === currentVal && m.ownerName);
    selectedName = fallbackUser?.ownerName || `成员 (${currentVal})`;
  }

  memberText.textContent = selectedName || '全部成员';
  if (memberBtn) {
    memberBtn.title = `切换查看人员 (当前: ${selectedName || '全部成员'})`;
  }
  memberList.innerHTML = items.join('');

  memberList.querySelectorAll('.custom-dropdown-item').forEach((item) => {
    item.addEventListener('click', () => {
      const val = item.dataset.value;
      const nativeSelect = $('serverMemberSelect');
      if (nativeSelect) {
        nativeSelect.value = val;
        nativeSelect.dispatchEvent(new Event('change'));
      } else {
        state.selectedUserId = val;
        refreshMemoViews();
        renderCustomMemberOptions();
      }
      closeAllCustomDropdowns();
    });
  });
}

function renderCustomMonthOptions() {
  const monthList = $('customMonthList');
  const monthText = $('customMonthText');
  const monthBtn = $('customMonthBtn');
  if (!monthList || !monthText) return;

  const currentVal = Number(state.monthsToShow || 1);
  monthText.textContent = `${currentVal}个月`;
  if (monthBtn) {
    monthBtn.title = `切换展示月数 (当前: ${currentVal}个月)`;
  }

  const items = [];
  for (let m = 1; m <= 12; m++) {
    const isSelected = currentVal === m;
    let tag = '';
    if (m === 1) tag = '<span class="item-tag default">默认</span>';
    else if (m === 6) tag = '<span class="item-tag">半年</span>';
    else if (m === 12) tag = '<span class="item-tag">全年</span>';

    items.push(`
      <div class="custom-dropdown-item ${isSelected ? 'selected' : ''}" data-value="${m}" role="option" aria-selected="${isSelected}">
        <div class="item-main">
          <i class="far fa-calendar-alt item-icon"></i>
          <span class="item-name">${m}个月</span>
        </div>
        ${tag}
        ${isSelected ? '<i class="fas fa-check item-check"></i>' : ''}
      </div>
    `);
  }

  monthList.innerHTML = items.join('');

  monthList.querySelectorAll('.custom-dropdown-item').forEach((item) => {
    item.addEventListener('click', () => {
      const val = item.dataset.value;
      const nativeSelect = $('monthCountSelect');
      if (nativeSelect) {
        nativeSelect.value = String(val);
        nativeSelect.dispatchEvent(new Event('change'));
      }
      closeAllCustomDropdowns();
    });
  });
}

function renderCustomDeliveryOptions() {
  const deliveryList = $('customDeliveryList');
  const deliveryText = $('customDeliveryText');
  const deliveryBtn = $('customDeliveryBtn');
  const nativeSelect = $('memoActualDeliverable');
  if (!deliveryList || !deliveryText || !nativeSelect) return;

  const currentVal = String(nativeSelect.value || '').trim();
  const options = Array.from(nativeSelect.options).filter((opt) => String(opt.value || '').trim() !== '');
  const selectedOpt = options.find((opt) => opt.value === currentVal);
  const displayLabel = selectedOpt ? selectedOpt.textContent.trim() : (currentVal ? `📦 ${currentVal}` : '⚠️ 请下拉选择交付方式');

  deliveryText.textContent = displayLabel;
  if (deliveryBtn) {
    deliveryBtn.disabled = Boolean(nativeSelect.disabled);
    deliveryBtn.title = currentVal ? `当前成果交付：${displayLabel}` : '必选项：请点击下拉选择成果交付方式';
  }

  const items = options.map((opt) => {
    const val = opt.value;
    const isSelected = val === currentVal;
    const label = opt.textContent.trim();
    return `
      <div class="custom-dropdown-item ${isSelected ? 'selected' : ''}" data-value="${escapeHtml(val)}" role="option" aria-selected="${isSelected}">
        <div class="item-main">
          <span class="item-name">${escapeHtml(label)}</span>
        </div>
        ${isSelected ? '<i class="fas fa-check item-check"></i>' : ''}
      </div>
    `;
  });

  deliveryList.innerHTML = items.join('');

  deliveryList.querySelectorAll('.custom-dropdown-item').forEach((item) => {
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      if (nativeSelect.disabled) return;
      const val = item.dataset.value || '';
      nativeSelect.value = val;
      nativeSelect.dispatchEvent(new Event('change'));
      renderCustomDeliveryOptions();
      closeAllCustomDropdowns();
    });
  });
}

function initCustomDropdowns() {
  const dropdownConfigs = [
    { dropdownId: 'customMemberSelect', btnId: 'customMemberBtn', menuId: 'customMemberMenu' },
    { dropdownId: 'customMonthSelect', btnId: 'customMonthBtn', menuId: 'customMonthMenu' },
    { dropdownId: 'customDeliverySelect', btnId: 'customDeliveryBtn', menuId: 'customDeliveryMenu' },
  ];

  dropdownConfigs.forEach(({ dropdownId, btnId, menuId }) => {
    const dropdown = $(dropdownId);
    const btn = $(btnId);
    const menu = $(menuId);
    if (!dropdown || !btn || !menu || btn.dataset.bound) return;

    btn.dataset.bound = 'true';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.disabled) return;
      const isExpanded = btn.getAttribute('aria-expanded') === 'true';
      closeAllCustomDropdowns();
      if (!isExpanded) {
        if (dropdownId === 'customDeliverySelect') {
          renderCustomDeliveryOptions();
        }
        menu.hidden = false;
        btn.classList.add('active');
        btn.setAttribute('aria-expanded', 'true');
      }
    });

    menu.addEventListener('click', (e) => {
      e.stopPropagation();
    });
  });

  // 点击外层标签也可呼起对应定制下拉
  $('memberSelectWrap')?.querySelector('label')?.addEventListener('click', (e) => {
    e.preventDefault();
    $('customMemberBtn')?.click();
  });
  $('monthCountSelectorWrap')?.querySelector('label')?.addEventListener('click', (e) => {
    e.preventDefault();
    $('customMonthBtn')?.click();
  });
  $('memoDeliveryPanel')?.querySelector('.memo-delivery-bar-label')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    $('customDeliveryBtn')?.click();
  });

  if (!document.body.dataset.dropdownOutsideBound) {
    document.body.dataset.dropdownOutsideBound = 'true';
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.custom-dropdown')) {
        closeAllCustomDropdowns();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeAllCustomDropdowns();
      }
    });

    window.addEventListener('resize', () => {
      closeAllCustomDropdowns();
    }, { passive: true });
  }

  renderCustomMemberOptions();
  renderCustomMonthOptions();
  renderCustomDeliveryOptions();
}

function injectServerCss() {
  const style = document.createElement('style');
  style.textContent = `
    #serverLoginOverlay {
      position: fixed;
      inset: 0;
      z-index: 9999;
      display: none;
      align-items: center;
      justify-content: center;
      background: #0f172a;
      padding: 24px;
      overflow-y: auto;
      box-sizing: border-box;
    }
    #serverSessionOverlay {
      position: fixed;
      inset: 0;
      z-index: 10000;
      display: none;
      align-items: center;
      justify-content: center;
      background: rgba(15, 23, 42, 0.7);
      padding: 20px;
    }
    .server-session-card {
      width: min(380px, calc(100vw - 32px));
      padding: 34px 28px;
      border-radius: 20px;
      background: var(--ui-surface, #ffffff);
      border: 1px solid var(--ui-border, rgba(0, 0, 0, 0.1));
      box-shadow: var(--ui-shadow, 0 20px 60px rgba(0, 0, 0, 0.22));
      text-align: center;
      color: var(--ui-text, #1c2024);
      display: flex;
      flex-direction: column;
      align-items: center;
      box-sizing: border-box;
    }
    .server-session-spinner-wrap {
      position: relative;
      width: 66px;
      height: 66px;
      margin: 0 auto 6px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .server-session-spinner {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      border: 4px solid rgba(67, 97, 238, 0.16);
      border-top-color: var(--primary-color, #4361ee);
      border-radius: 50%;
      animation: server-session-spin 0.9s cubic-bezier(0.5, 0.1, 0.5, 0.9) infinite;
      box-sizing: border-box;
    }
    .server-session-percent {
      position: relative;
      z-index: 2;
      font-size: 15px;
      font-weight: 800;
      font-family: ui-monospace, SFMono-Regular, "Cascadia Code", Menlo, Monaco, Consolas, monospace;
      color: var(--primary-color, #4361ee);
      letter-spacing: -0.5px;
      user-select: none;
      line-height: 1;
    }
    .server-session-card h2 {
      margin: 14px 0 6px;
      color: var(--ui-text, #1c2024);
      font-size: 1.25rem;
      font-weight: 700;
    }
    .server-session-progress {
      width: 100%;
      height: 6px;
      background: rgba(67, 97, 238, 0.12);
      border-radius: 999px;
      overflow: hidden;
      margin: 14px 0 10px;
      box-sizing: border-box;
    }
    .server-session-progress-fill {
      height: 100%;
      width: 0%;
      border-radius: 999px;
      background: linear-gradient(90deg, #4361ee, #4cc9f0);
      transition: width 0.28s cubic-bezier(0.4, 0, 0.2, 1);
    }
    .server-session-card p {
      margin: 0;
      color: var(--ui-text-muted, #6c757d);
      font-size: 0.88rem;
      line-height: 1.6;
    }
    .server-session-actions {
      display: flex;
      justify-content: center;
      gap: 10px;
      margin-top: 22px;
      width: 100%;
    }
    .server-session-actions button {
      padding: 10px 16px;
      border: 0;
      border-radius: 8px;
      background: linear-gradient(135deg, var(--primary-color), var(--secondary-color));
      color: white;
      font-weight: 700;
      cursor: pointer;
      font-size: 0.9rem;
      transition: transform 0.15s, opacity 0.15s;
    }
    .server-session-actions button:hover {
      opacity: 0.92;
      transform: translateY(-1px);
    }
    .server-session-actions button:last-child {
      background: #6c757d;
    }
    .server-session-actions button[hidden],
    .server-session-spinner-wrap[hidden],
    .server-session-spinner[hidden],
    .server-session-progress[hidden] {
      display: none;
    }
    @keyframes server-session-spin {
      to { transform: rotate(360deg); }
    }

    /* 新企业级双栏登录容器 */
    .server-login-container {
      width: min(980px, 100%);
      background: #ffffff;
      border-radius: 20px;
      box-shadow: 0 15px 40px rgba(0, 0, 0, 0.25);
      display: grid;
      grid-template-columns: 4.4fr 5.6fr;
      overflow: hidden;
      box-sizing: border-box;
      text-align: left;
    }

    /* 左侧品牌区 */
    .server-login-brand {
      background: #1e1b4b;
      color: #ffffff;
      padding: 40px 36px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      position: relative;
      box-sizing: border-box;
    }

    .server-brand-logo-row {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .server-brand-logo-icon {
      width: 44px;
      height: 44px;
      background: rgba(255, 255, 255, 0.15);
      border: 1px solid rgba(255, 255, 255, 0.25);
      border-radius: 12px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 22px;
    }

    .server-brand-title-wrap {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .server-brand-app-name {
      font-size: 1.15rem;
      font-weight: 800;
      letter-spacing: -0.3px;
      color: #ffffff;
    }

    .server-brand-badge {
      font-size: 0.65rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      padding: 2px 7px;
      border-radius: 999px;
      background: rgba(99, 102, 241, 0.35);
      border: 1px solid rgba(165, 180, 252, 0.3);
      color: #e0e7ff;
    }

    .server-brand-dept {
      font-size: 0.78rem;
      color: rgba(224, 231, 255, 0.75);
      margin-top: 2px;
    }

    .server-brand-hero {
      margin-top: 36px;
    }

    .server-status-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.1);
      border: 1px solid rgba(255, 255, 255, 0.15);
      font-size: 0.75rem;
      color: #c7d2fe;
      margin-bottom: 14px;
    }

    .server-status-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #34d399;
    }

    .server-brand-heading {
      font-size: 1.55rem;
      font-weight: 800;
      line-height: 1.35;
      color: #ffffff;
      margin-bottom: 12px;
      letter-spacing: -0.4px;
    }

    .server-brand-desc {
      font-size: 0.8rem;
      line-height: 1.6;
      color: rgba(224, 231, 255, 0.8);
      margin: 0;
    }

    .server-brand-preview-card {
      margin: 28px 0;
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 16px;
      padding: 16px;
    }

    .server-preview-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 0.78rem;
      color: #c7d2fe;
      margin-bottom: 10px;
    }

    .server-preview-title {
      display: flex;
      align-items: center;
      gap: 6px;
      font-weight: 600;
    }

    .server-preview-indicator {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #818cf8;
    }

    .server-preview-tag {
      font-size: 0.65rem;
      padding: 2px 6px;
      border-radius: 4px;
      background: rgba(16, 185, 129, 0.2);
      color: #6ee7b7;
    }

    .server-preview-list {
      background: rgba(0, 0, 0, 0.22);
      border-radius: 10px;
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 7px;
      font-size: 0.75rem;
    }

    .server-preview-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      color: rgba(255, 255, 255, 0.9);
    }

    .server-preview-sub {
      font-size: 0.65rem;
      color: rgba(255, 255, 255, 0.5);
    }

    .server-preview-alert {
      font-size: 0.65rem;
      color: #fcd34d;
      font-weight: 600;
    }

    .server-preview-foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 0.72rem;
      color: rgba(224, 231, 255, 0.8);
      margin-top: 10px;
    }

    .server-brand-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 0.7rem;
      color: rgba(199, 210, 254, 0.75);
      border-top: 1px solid rgba(255, 255, 255, 0.1);
      padding-top: 14px;
    }

    /* 右侧表单区 */
    .server-login-form-area {
      padding: 36px 42px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      background: #ffffff;
      box-sizing: border-box;
    }

    .server-form-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 0.75rem;
      color: #94a3b8;
      margin-bottom: 20px;
    }

    .server-online-badge {
      display: flex;
      align-items: center;
      gap: 5px;
      padding: 3px 8px;
      border-radius: 999px;
      background: #f1f5f9;
      color: #475569;
      font-weight: 500;
    }

    .server-online-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #10b981;
    }

    .server-auth-header-text {
      text-align: left;
      margin-bottom: 20px;
    }

    .server-auth-header-text h2 {
      font-size: 1.5rem;
      font-weight: 800;
      color: #0f172a;
      letter-spacing: -0.3px;
      margin: 0 0 6px 0;
    }

    .server-auth-header-text p {
      font-size: 0.8rem;
      color: #64748b;
      margin: 0;
    }

    .server-auth-tabs {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 4px;
      background: #f1f5f9;
      border-radius: 12px;
      padding: 4px;
      margin-bottom: 22px;
    }

    .server-auth-tabs button {
      width: 100%;
      padding: 8px 4px;
      border: 0;
      border-radius: 9px;
      background: transparent;
      color: #64748b;
      font-weight: 600;
      font-size: 0.78rem;
      cursor: pointer;
      transition: all 0.15s ease;
    }

    .server-auth-tabs button.active {
      background: #ffffff;
      color: #4338ca;
      font-weight: 700;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
    }

    .server-auth-panel {
      display: none;
      text-align: left;
    }

    .server-auth-panel.active {
      display: block;
    }

    .server-form-field {
      margin-bottom: 14px;
    }

    .server-form-field label {
      display: block;
      font-size: 0.78rem;
      font-weight: 600;
      color: #334155;
      margin-bottom: 6px;
    }

    .server-label-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 6px;
    }

    .server-link-btn {
      background: none;
      border: 0;
      padding: 0;
      color: #4f46e5;
      font-size: 0.72rem;
      cursor: pointer;
    }

    .server-link-btn:hover {
      text-decoration: underline;
    }

    .server-input-box {
      position: relative;
      display: flex;
      align-items: center;
      border: 1.5px solid #e2e8f0;
      background: #f8fafc;
      border-radius: 10px;
      transition: all 0.18s ease;
    }

    .server-input-box:focus-within {
      border-color: #6366f1;
      background: #ffffff;
      box-shadow: 0 0 0 3px rgba(99, 102, 241, 0.12);
    }

    .server-input-icon {
      padding-left: 12px;
      font-size: 14px;
      opacity: 0.55;
      user-select: none;
    }

    .server-input-box input {
      width: 100%;
      padding: 10px 12px 10px 10px;
      border: 0;
      background: transparent;
      font-size: 0.85rem;
      color: #0f172a;
      outline: none;
      box-sizing: border-box;
    }

    #serverLoginUser { min-width: 0; }

    .server-login-history { flex-shrink: 0; }
    .server-login-history summary {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 38px;
      min-height: 40px;
      list-style: none;
      cursor: pointer;
      color: #64748b;
      border-left: 1px solid rgba(148, 163, 184, 0.2);
      border-radius: 0 9px 9px 0;
    }
    .server-login-history summary::-webkit-details-marker { display: none; }
    .server-login-history summary:hover,
    .server-login-history summary:focus-visible { color: #6366f1; background: rgba(99, 102, 241, 0.08); }
    .server-login-history[open] summary i { transform: rotate(180deg); }
    .server-history-menu {
      position: absolute;
      top: calc(100% + 6px);
      left: 0;
      right: 0;
      z-index: 20;
      padding: 6px;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      background: #fff;
      color: #334155;
      box-shadow: 0 10px 25px rgba(15, 23, 42, 0.14);
      max-height: 240px;
      overflow-y: auto;
    }
    .server-history-heading { padding: 4px 8px 6px; font-size: 0.72rem; color: #64748b; }
    .server-history-row { display: flex; align-items: center; gap: 4px; }
    .server-history-account, .server-history-remove {
      display: flex;
      align-items: center;
      min-height: 40px;
      border: 0;
      border-radius: 6px;
      background: transparent;
      color: inherit;
      cursor: pointer;
    }
    .server-history-account { flex: 1; min-width: 0; gap: 8px; padding: 8px; text-align: left; font-size: 0.85rem; }
    .server-history-account i { color: #94a3b8; flex-shrink: 0; }
    .server-history-account span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .server-history-remove { justify-content: center; width: 36px; flex-shrink: 0; color: #94a3b8; }
    .server-history-account:hover, .server-history-account:focus-visible { background: rgba(99, 102, 241, 0.08); color: #4f46e5; }
    .server-history-remove:hover, .server-history-remove:focus-visible { background: rgba(239, 68, 68, 0.08); color: #ef4444; }
    .server-history-empty { padding: 12px 8px; color: #94a3b8; font-size: 0.78rem; }
    html[data-theme="dark"] .server-history-menu { background: #1e293b; border-color: #334155; color: #e2e8f0; }
    html[data-theme="dark"] .server-history-account:hover,
    html[data-theme="dark"] .server-history-account:focus-visible { color: #a5b4fc; background: rgba(129, 140, 248, 0.15); }

    .server-eye-btn {
      padding: 0 12px;
      background: none;
      border: 0;
      cursor: pointer;
      font-size: 14px;
      opacity: 0.65;
      transition: opacity 0.15s;
    }

    .server-eye-btn:hover {
      opacity: 1;
    }

    .server-select-box select {
      width: 100%;
      padding: 10px 12px;
      border: 1.5px solid #e2e8f0;
      background: #f8fafc;
      border-radius: 10px;
      font-size: 0.85rem;
      color: #0f172a;
      outline: none;
      box-sizing: border-box;
      transition: all 0.18s ease;
    }

    .server-select-box select:focus {
      border-color: #6366f1;
      background: #ffffff;
      box-shadow: 0 0 0 3px rgba(99, 102, 241, 0.12);
    }

    .server-hint-text {
      font-size: 0.7rem;
      color: #64748b;
      margin-top: 6px;
      line-height: 1.4;
    }

    .req-star {
      color: #f43f5e;
    }

    .server-remember-row {
      display: flex;
      align-items: center;
      gap: 8px;
      margin: 12px 0 16px;
      font-size: 0.78rem;
      color: #475569;
      cursor: pointer;
    }

    .server-remember-row input {
      width: 15px;
      height: 15px;
      accent-color: #4f46e5;
      cursor: pointer;
    }

    #serverLoginButton, #serverRegisterButton, #serverChangePasswordButton {
      width: 100%;
      padding: 11px 16px;
      border: 0;
      border-radius: 11px;
      background: #4f46e5;
      color: #ffffff;
      font-weight: 700;
      font-size: 0.85rem;
      letter-spacing: 0.3px;
      cursor: pointer;
    }

    #serverLoginButton:active, #serverRegisterButton:active, #serverChangePasswordButton:active {
      opacity: 0.85;
    }

    .btn-register-action {
      background: #059669 !important;
    }

    .server-login-error {
      min-height: 20px;
      margin-top: 12px;
      font-size: 0.78rem;
      color: #e11d48;
      background: #ffe4e6;
      border: 1px solid #fecdd3;
      border-radius: 8px;
      padding: 7px 10px;
      text-align: center;
      display: none;
    }

    .server-login-error:not(:empty) {
      display: block;
    }

    .server-form-footer {
      margin-top: 20px;
      padding-top: 14px;
      border-top: 1px solid #f1f5f9;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 0.7rem;
      color: #94a3b8;
    }

    /* ========================================================
       现代化主工作台全局顶栏 (App Topbar)
       ======================================================== */
    header.app-topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 10px 18px;
      margin-bottom: 12px;
      background: linear-gradient(135deg, var(--primary-color), var(--secondary-color));
      border-radius: var(--border-radius);
      box-shadow: 0 4px 20px rgba(0, 0, 0, 0.08);
      color: white;
      position: relative;
      z-index: 20;
      text-align: left;
    }
    header.app-topbar::before {
      display: none;
    }

    .topbar-left {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-shrink: 0;
    }
    .app-brand {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .app-brand .app-logo {
      font-size: 1.4rem;
      line-height: 1;
    }
    .app-brand .app-title {
      font-size: 1.15rem;
      font-weight: 800;
      margin: 0;
      color: white;
      text-shadow: none;
      letter-spacing: -0.01em;
      white-space: nowrap;
    }
    .topbar-user-badge {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 3px 10px;
      background: rgba(255, 255, 255, 0.18);
      backdrop-filter: blur(8px);
      border: 1px solid rgba(255, 255, 255, 0.28);
      border-radius: 999px;
      font-size: 0.8rem;
      font-weight: 500;
      color: rgba(255, 255, 255, 0.95);
      white-space: nowrap;
    }
    .topbar-user-badge strong {
      color: white;
      font-weight: 700;
    }

    /* 顶部日历周期快速切换胶囊 */
    .topbar-nav {
      display: flex;
      align-items: center;
      gap: 4px;
      background: rgba(255, 255, 255, 0.22);
      backdrop-filter: blur(10px);
      border: 1px solid rgba(255, 255, 255, 0.32);
      padding: 3px 6px;
      border-radius: 10px;
    }
    .topbar-nav .nav-button {
      background: transparent;
      border: none;
      color: white;
      width: 30px;
      height: 30px;
      border-radius: 6px;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background 0.15s ease, transform 0.1s ease;
      font-size: 0.85rem;
    }
    .topbar-nav .nav-button:hover {
      background: rgba(255, 255, 255, 0.28);
    }
    .topbar-nav .nav-button:active {
      transform: scale(0.94);
    }
    .topbar-nav .current-period {
      padding: 0 10px;
      font-weight: 700;
      font-size: 0.92rem;
      letter-spacing: 0.02em;
      white-space: nowrap;
      color: white;
      min-width: 140px;
      text-align: center;
    }
    .topbar-nav .today-btn {
      width: auto;
      padding: 0 10px;
      height: 28px;
      font-size: 0.78rem;
      font-weight: 700;
      background: white;
      color: var(--primary-color);
      border-radius: 6px;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.12);
      margin-left: 2px;
      cursor: pointer;
    }
    .topbar-nav .today-btn:hover {
      background: #f8fafc;
      color: var(--secondary-color);
    }

    /* 顶栏右侧工具区 */
    .topbar-right {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-shrink: 0;
    }
    .topbar-member-selector {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 0.82rem;
      color: white;
      white-space: nowrap;
    }
    .topbar-member-selector label {
      cursor: pointer;
    }
    .topbar-member-selector select {
      padding: 5px 8px;
      border-radius: 6px;
      border: 1px solid rgba(255, 255, 255, 0.35);
      background: rgba(255, 255, 255, 0.92);
      color: #1e293b;
      font-size: 0.82rem;
      font-weight: 600;
      outline: none;
      cursor: pointer;
    }
    .topbar-theme-toggle {
      width: 32px;
      height: 32px;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.2);
      border: 1px solid rgba(255, 255, 255, 0.35);
      color: white;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 0.92rem;
      cursor: pointer;
      transition: all 0.2s ease;
      flex-shrink: 0;
    }
    .topbar-theme-toggle:hover {
      background: rgba(255, 255, 255, 0.32);
    }
    .topbar-theme-toggle:active {
      transform: scale(0.92);
    }
    .login-corner-bar {
      position: absolute;
      top: 20px;
      right: 24px;
      z-index: 10001;
    }
    .login-theme-toggle {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 7px 14px;
      border-radius: 999px;
      font-size: 0.82rem;
      font-weight: 600;
      cursor: pointer;
    }
    html[data-theme="dark"] .login-theme-toggle {
      background: #1e293b;
      border: 1px solid rgba(255, 255, 255, 0.16);
      color: #e2e8f0;
    }
    html[data-theme="dark"] .login-theme-toggle:hover {
      background: #334155;
      color: #ffffff;
    }
    html[data-theme="light"] .login-theme-toggle {
      background: #ffffff;
      border: 1px solid #cbd5e1;
      color: #334155;
    }
    html[data-theme="light"] .login-theme-toggle:hover {
      background: #f1f5f9;
      color: #0f172a;
    }
    .topbar-logout-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 6px 12px;
      background: rgba(255, 255, 255, 0.18);
      border: 1px solid rgba(255, 255, 255, 0.32);
      border-radius: 6px;
      color: white;
      font-size: 0.82rem;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .topbar-logout-btn:hover {
      background: rgba(225, 29, 72, 0.85);
      border-color: rgba(225, 29, 72, 0.85);
    }

    /* ========================================================
       工作台二级控制栏 (Workspace Subbar)
       ======================================================== */
    .toolbar.workspace-subbar {
      margin: 0 0 16px 0 !important;
      padding: 10px 16px;
      background: white;
      border-radius: var(--border-radius);
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.05);
      border: 1px solid #eef2f6;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      flex-wrap: wrap;
      width: 100% !important;
      max-width: 100% !important;
      box-sizing: border-box !important;
    }
    .month-count-selector {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 0.84rem;
      color: #475569;
      white-space: nowrap;
    }
    .month-count-selector select {
      padding: 6px 10px;
      border: 1.5px solid #e2e8f0;
      border-radius: 6px;
      background: #f8fafc;
      font-size: 0.84rem;
      font-weight: 500;
      color: #334155;
      outline: none;
      cursor: pointer;
    }
    .server-disabled-note {
      padding: 10px 12px;
      border-radius: 8px;
      background: #fff8e1;
      color: #8a5a00;
      margin-bottom: 12px;
      line-height: 1.6;
    }

    /* ========================================================
       通用新增微组件与卡片基础
       ======================================================== */
    .daily-quick-add-box {
      margin-bottom: 20px;
      padding: 16px;
      border-radius: 12px;
      transition: all 0.2s ease;
    }
    .daily-quick-add-title {
      font-size: 0.95rem;
      font-weight: 700;
      margin-bottom: 12px;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .daily-quick-add-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 10px;
    }
    .daily-quick-memo-input {
      min-width: 0;
      width: 100%;
      box-sizing: border-box;
      padding: 10px 14px;
      border-radius: 8px;
      font-size: 0.95rem;
      transition: all 0.2s ease;
      outline: none;
    }
    .daily-quick-add-btn {
      padding: 0 22px;
      background: linear-gradient(135deg, var(--primary-color), var(--secondary-color));
      color: white;
      border: none;
      border-radius: 8px;
      font-weight: 700;
      cursor: pointer;
      transition: all 0.2s ease;
      box-shadow: 0 2px 8px rgba(37, 99, 235, 0.25);
    }
    .daily-quick-add-btn:hover {
      transform: translateY(-1px);
      box-shadow: 0 4px 12px rgba(37, 99, 235, 0.35);
    }
    .data-stats-card {
      margin-top: 20px;
      padding: 16px 18px;
      border-radius: 12px;
      transition: all 0.2s ease;
    }
    .data-stats-card h4 {
      margin: 0 0 10px;
      font-size: 1rem;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .rank-crown-mini {
      font-size: 0.95rem;
      margin-left: 4px;
    }
    .stat-completed {
      color: #10b981;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .stat-pending {
      color: #64748b;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }

    /* ========================================================
       1. 浅色模式 (Light Mode) - 优雅质感与层次优化
       ======================================================== */
    html[data-theme="light"] body {
      background: #f4f6fa !important;
      color: #0f172a !important;
    }
    /* 浅色模式：顶栏全新升级为高阶微磨砂纯净底色（告别生硬深蓝） */
    html[data-theme="light"] header.app-topbar {
      background: rgba(255, 255, 255, 0.94) !important;
      backdrop-filter: blur(16px) !important;
      border-bottom: 1px solid #e2e8f0 !important;
      color: #0f172a !important;
      box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04), 0 6px 20px -4px rgba(15, 23, 42, 0.03) !important;
    }
    html[data-theme="light"] .app-brand .app-title {
      color: #0f172a !important;
      font-weight: 800 !important;
    }
    html[data-theme="light"] .topbar-user-badge {
      background: #f1f5f9 !important;
      border: 1px solid #e2e8f0 !important;
      color: #334155 !important;
    }
    html[data-theme="light"] .topbar-user-badge strong {
      color: #0f172a !important;
    }
    html[data-theme="light"] .topbar-nav {
      background: #f1f5f9 !important;
      border: 1px solid #e2e8f0 !important;
    }
    html[data-theme="light"] .topbar-nav .nav-button {
      color: #475569 !important;
    }
    html[data-theme="light"] .topbar-nav .nav-button:hover {
      background: #e2e8f0 !important;
      color: #0f172a !important;
    }
    html[data-theme="light"] .topbar-nav .current-period {
      color: #0f172a !important;
      font-weight: 700 !important;
    }
    html[data-theme="light"] .topbar-nav .today-btn {
      background: #2563eb !important;
      color: #ffffff !important;
      box-shadow: 0 2px 6px rgba(37, 99, 235, 0.25) !important;
    }
    html[data-theme="light"] .topbar-nav .today-btn:hover {
      background: #1d4ed8 !important;
      color: #ffffff !important;
    }
    html[data-theme="light"] .topbar-member-selector {
      color: #475569 !important;
    }
    html[data-theme="light"] .topbar-member-selector select {
      background: #f1f5f9 !important;
      border: 1px solid #e2e8f0 !important;
      color: #0f172a !important;
    }
    html[data-theme="light"] .topbar-theme-toggle,
    html[data-theme="light"] .topbar-logout-btn {
      background: #f1f5f9 !important;
      border: 1px solid #e2e8f0 !important;
      color: #475569 !important;
    }
    html[data-theme="light"] .topbar-theme-toggle:hover,
    html[data-theme="light"] .topbar-logout-btn:hover {
      background: #e2e8f0 !important;
      color: #0f172a !important;
    }

    html[data-theme="light"] .toolbar.workspace-subbar {
      background: #ffffff !important;
      border: 1px solid #e2e8f0 !important;
      box-shadow: 0 2px 10px -2px rgba(15, 23, 42, 0.04) !important;
      border-radius: 12px !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
      width: 100% !important;
      box-sizing: border-box !important;
    }
    html[data-theme="light"] .search-container {
      background: #f8fafc !important;
      border: 1.5px solid #e2e8f0 !important;
      border-radius: 8px !important;
    }
    html[data-theme="light"] .search-container:focus-within {
      background: #ffffff !important;
      border-color: #2563eb !important;
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12) !important;
    }
    html[data-theme="light"] .search-input {
      background: transparent !important;
      color: #0f172a !important;
    }
    html[data-theme="light"] .search-icon {
      color: #64748b !important;
    }
    html[data-theme="light"] .month-count-selector {
      color: #475569 !important;
    }
    html[data-theme="light"] .month-count-selector select {
      background: #f8fafc !important;
      border: 1.5px solid #e2e8f0 !important;
      border-radius: 8px !important;
      color: #0f172a !important;
    }

    /* 浅色模式：月历卡片与网格（纯白卡片+细描边+清晰网格） */
    html[data-theme="light"] .month-calendar {
      background: #ffffff !important;
      border: 1px solid #e2e8f0 !important;
      border-radius: 16px !important;
      box-shadow: 0 4px 20px -2px rgba(15, 23, 42, 0.05), 0 2px 6px -1px rgba(15, 23, 42, 0.02) !important;
    }
    html[data-theme="light"] .month-header {
      border-bottom: 1px solid #f1f5f9 !important;
    }
    html[data-theme="light"] .month-title {
      color: #0f172a !important;
      font-weight: 800 !important;
      font-size: 1.35rem !important;
    }
    html[data-theme="light"] .stat-item {
      background: #f8fafc !important;
      border: 1px solid #e2e8f0 !important;
      color: #334155 !important;
      font-weight: 700 !important;
      border-radius: 999px !important;
    }
    html[data-theme="light"] .stat-item.total {
      color: #2563eb !important;
      background: #eff6ff !important;
      border-color: #bfdbfe !important;
    }
    html[data-theme="light"] .stat-item.completed {
      color: #059669 !important;
      background: #ecfdf5 !important;
      border-color: #a7f3d0 !important;
    }
    html[data-theme="light"] .stat-item.pending {
      color: #dc2626 !important;
      background: #fef2f2 !important;
      border-color: #fecaca !important;
    }
    html[data-theme="light"] .stat-item.active {
      box-shadow: 0 0 0 2px currentColor !important;
    }
    html[data-theme="light"] .weekdays div {
      background: #f8fafc !important;
      color: #64748b !important;
      font-weight: 600 !important;
      border-radius: 6px !important;
    }
    html[data-theme="light"] .calendar-day {
      background-color: #ffffff !important;
      border: 1px solid #e8ecf4 !important;
      border-radius: 8px !important;
      transition: all 0.15s ease !important;
    }
    html[data-theme="light"] .calendar-day:hover {
      background-color: #f8faff !important;
      border-color: #93c5fd !important;
      box-shadow: 0 4px 12px rgba(37, 99, 235, 0.08) !important;
    }
    html[data-theme="light"] .calendar-day.other-month {
      background-color: #f4f7fb !important;
      border: 1px dashed #dbe3ef !important;
      color: #64748b !important;
      opacity: 1 !important;
    }
    html[data-theme="light"] .calendar-day.other-month .day-number-text {
      color: #64748b !important;
      font-weight: 600 !important;
    }
    html[data-theme="light"] .calendar-day.other-month .day-memo-item {
      opacity: 0.88;
    }
    html[data-theme="light"] .calendar-day.other-month .day-memo-item:hover {
      opacity: 1;
    }
    html[data-theme="light"] .calendar-day.today {
      background: linear-gradient(180deg, #eff6ff 0%, #ffffff 100%) !important;
      border: 1.5px solid #2563eb !important;
      box-shadow: inset 0 0 0 1px #2563eb, 0 2px 8px rgba(37, 99, 235, 0.15) !important;
    }
    html[data-theme="light"] .calendar-day .day-number {
      color: #1e293b !important;
      font-weight: 600 !important;
      font-size: 0.92rem !important;
      display: flex !important;
      align-items: center !important;
      justify-content: space-between !important;
      width: 100% !important;
    }
    .calendar-day .day-add {
      opacity: 0;
      width: 20px;
      height: 20px;
      border-radius: 50%;
      border: none;
      background: rgba(37, 99, 235, 0.12);
      color: #2563eb;
      font-size: 10px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: all 0.18s ease;
      padding: 0;
      line-height: 1;
    }
    html[data-theme="light"] .calendar-day:hover .day-add {
      opacity: 1;
    }
    html[data-theme="light"] .calendar-day .day-add:hover {
      background: #2563eb;
      color: #ffffff !important;
      transform: scale(1.15);
    }
    #dailyDetailList .empty-state {
      cursor: pointer;
      padding: 20px 14px;
      border-radius: 12px;
      transition: all 0.2s ease;
    }
    #dailyDetailList .empty-state:hover {
      background: rgba(37, 99, 235, 0.06);
      transform: scale(1.02);
    }
    html[data-theme="light"] .day-memo-item {
      background-color: #ffffff !important;
      border: 1px solid #e2e8f0 !important;
      border-left: 3.5px solid var(--memo-color, #3b82f6) !important;
      border-radius: 6px !important;
      color: #1e293b !important;
      font-weight: 400 !important;
      font-size: 0.8125rem !important;
      line-height: 1.38 !important;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04) !important;
      transition: all 0.15s ease !important;
    }
    html[data-theme="light"] .day-memo-item:hover {
      background-color: #f8fafc !important;
      border-color: #cbd5e1 !important;
      transform: translateY(-1px) !important;
      box-shadow: 0 3px 8px rgba(0, 0, 0, 0.08) !important;
    }
    html[data-theme="light"] .day-memo-item.completed {
      background-color: #f8fafc !important;
      color: #94a3b8 !important;
      font-weight: 400 !important;
      text-decoration: line-through !important;
      text-decoration-thickness: 1px !important;
      text-decoration-color: rgba(148, 163, 184, 0.75) !important;
      border-color: #edf2f7 !important;
      opacity: 0.7 !important;
    }
    html[data-theme="light"] .memo-count {
      background: #f1f5f9 !important;
      color: #475569 !important;
      border: 1px solid #e2e8f0 !important;
      border-radius: 999px !important;
      font-weight: 600 !important;
      font-size: 0.72rem !important;
    }

    /* 浅色模式：团队完成竞赛榜 (彻底解决文字白透问题并优雅升级) */
    html[data-theme="light"] .team-leaderboard {
      background: linear-gradient(180deg, #ffffff 0%, #fbfcfe 100%) !important;
      border: 1px solid #e2e8f0 !important;
      border-radius: 16px !important;
      box-shadow: 0 4px 20px -2px rgba(15, 23, 42, 0.05), 0 2px 6px -1px rgba(15, 23, 42, 0.02) !important;
      color: #0f172a !important;
    }
    html[data-theme="light"] .leaderboard-header h2 {
      color: #0f172a !important;
      font-weight: 800 !important;
    }
    html[data-theme="light"] .leaderboard-header p {
      color: #64748b !important;
    }
    html[data-theme="light"] .leaderboard-kicker {
      color: #4338ca !important;
      background: #eef2ff !important;
      border: 1px solid #e0e7ff !important;
      border-radius: 999px !important;
      padding: 3px 12px !important;
      font-weight: 700 !important;
      width: fit-content !important;
    }
    html[data-theme="light"] .leaderboard-champion {
      background: linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%) !important;
      border: 1.5px solid #fde68a !important;
      box-shadow: 0 4px 14px rgba(245, 158, 11, 0.16) !important;
      color: #78350f !important;
      border-radius: 14px !important;
    }
    html[data-theme="light"] .leaderboard-champion .champion-label {
      color: #92400e !important;
      font-weight: 700 !important;
    }
    html[data-theme="light"] .leaderboard-champion strong {
      color: #78350f !important;
      font-weight: 800 !important;
    }
    html[data-theme="light"] .leaderboard-champion .champion-crown {
      background: #fef08a !important;
      border: 1px solid #fde047 !important;
      box-shadow: inset 0 1px 2px rgba(255, 255, 255, 0.6) !important;
    }
    html[data-theme="light"] .leaderboard-card {
      background: #ffffff !important;
      border: 1px solid #eef2f6 !important;
      border-radius: 14px !important;
      box-shadow: 0 2px 8px -1px rgba(15, 23, 42, 0.04), 0 1px 3px rgba(15, 23, 42, 0.02) !important;
      transition: all 0.2s ease !important;
    }
    html[data-theme="light"] .leaderboard-card:hover {
      background: #ffffff !important;
      border-color: #cbd5e1 !important;
      box-shadow: 0 12px 28px -6px rgba(15, 23, 42, 0.09) !important;
      transform: translateY(-2px) !important;
    }
    html[data-theme="light"] .leaderboard-card.rank-1 {
      background: linear-gradient(145deg, #ffffff 50%, #fffdf0 100%) !important;
      border: 1.5px solid #fef08a !important;
      box-shadow: 0 4px 18px rgba(234, 179, 8, 0.14) !important;
    }
    html[data-theme="light"] .leaderboard-card.rank-1 .leaderboard-rank {
      background: linear-gradient(135deg, #f59e0b, #d97706) !important;
      box-shadow: 0 2px 6px rgba(245, 158, 11, 0.35) !important;
    }
    html[data-theme="light"] .leaderboard-card.rank-2 .leaderboard-rank {
      background: linear-gradient(135deg, #94a3b8, #64748b) !important;
    }
    html[data-theme="light"] .leaderboard-card.rank-3 .leaderboard-rank {
      background: linear-gradient(135deg, #d97706, #b45309) !important;
    }
    html[data-theme="light"] .leaderboard-card.active {
      outline: 2.5px solid #2563eb !important;
      outline-offset: 2px !important;
    }
    html[data-theme="light"] .leaderboard-name {
      color: #0f172a !important;
      font-weight: 700 !important;
    }
    html[data-theme="light"] .leaderboard-role {
      color: #64748b !important;
    }
    html[data-theme="light"] .leaderboard-rate {
      color: #2563eb !important;
      font-weight: 800 !important;
    }
    html[data-theme="light"] .leaderboard-card.is-complete .leaderboard-rate {
      color: #059669 !important;
    }
    html[data-theme="light"] .leaderboard-bar {
      background: #f1f5f9 !important;
      height: 7px !important;
    }
    html[data-theme="light"] .leaderboard-bar-fill {
      background: linear-gradient(90deg, #3b82f6, #6366f1) !important;
    }
    html[data-theme="light"] .leaderboard-card.is-complete .leaderboard-bar-fill {
      background: linear-gradient(90deg, #10b981, #059669) !important;
    }
    html[data-theme="light"] .leaderboard-stats {
      color: #64748b !important;
    }
    html[data-theme="light"] .leaderboard-empty {
      background: #f8fafc !important;
      border: 1px dashed #cbd5e1 !important;
      color: #64748b !important;
    }

    /* 浅色模式：研发大屏 (Dashboard) */
    html[data-theme="light"] .dashboard-page {
      background: radial-gradient(circle at 12% 8%, rgba(14, 165, 233, 0.07), transparent 35%),
                  radial-gradient(circle at 92% 10%, rgba(99, 102, 241, 0.06), transparent 35%),
                  linear-gradient(180deg, #f8fafc 0%, #f1f5f9 100%) !important;
      border: 1px solid #e2e8f0 !important;
      box-shadow: 0 10px 30px rgba(15, 23, 42, 0.06) !important;
      color: #0f172a !important;
    }
    html[data-theme="light"] .dashboard-hero {
      background: linear-gradient(135deg, #ffffff 0%, #f8fafc 100%) !important;
      border: 1px solid #e2e8f0 !important;
      box-shadow: 0 4px 16px rgba(15, 23, 42, 0.04) !important;
      color: #0f172a !important;
    }
    html[data-theme="light"] .dashboard-kicker {
      color: #0284c7 !important;
    }
    html[data-theme="light"] .kicker-pulse-dot {
      background: #0284c7 !important;
      box-shadow: 0 0 6px rgba(2, 132, 199, 0.4) !important;
    }
    html[data-theme="light"] #dashboardTitle {
      color: #0f172a !important;
      font-weight: 850 !important;
    }
    html[data-theme="light"] #dashboardSubtitle {
      color: #64748b !important;
    }
    html[data-theme="light"] .dashboard-actions .btn-secondary {
      background: #f1f5f9 !important;
      border: 1px solid #cbd5e1 !important;
      color: #334155 !important;
    }
    html[data-theme="light"] .dashboard-actions .btn-secondary:hover {
      background: #e2e8f0 !important;
      color: #0f172a !important;
    }
    html[data-theme="light"] .dashboard-actions .btn-primary {
      background: linear-gradient(135deg, #0284c7, #2563eb) !important;
      border: 1px solid transparent !important;
      color: #ffffff !important;
      box-shadow: 0 4px 12px rgba(37, 99, 235, 0.25) !important;
    }
    html[data-theme="light"] .dashboard-metric {
      background: #ffffff !important;
      border: 1px solid #e2e8f0 !important;
      box-shadow: 0 3px 12px rgba(15, 23, 42, 0.04) !important;
    }
    html[data-theme="light"] .dashboard-metric-label {
      color: #64748b !important;
    }
    html[data-theme="light"] .dashboard-metric-value {
      color: #0f172a !important;
      font-weight: 900 !important;
    }
    html[data-theme="light"] .dashboard-card {
      background: #ffffff !important;
      border: 1px solid #e2e8f0 !important;
      box-shadow: 0 4px 16px rgba(15, 23, 42, 0.04) !important;
    }
    html[data-theme="light"] .dashboard-card-title {
      border-bottom: 1px solid #f1f5f9 !important;
      color: #0f172a !important;
    }
    html[data-theme="light"] .dashboard-card-title span {
      color: #0f172a !important;
      font-weight: 800 !important;
    }
    html[data-theme="light"] .dashboard-card-title small {
      color: #64748b !important;
    }
    html[data-theme="light"] .dashboard-user-row {
      background: #ffffff !important;
      border: 1px solid #f1f5f9 !important;
    }
    html[data-theme="light"] .dashboard-user-row:hover {
      background: #f8fafc !important;
      border-color: #cbd5e1 !important;
      box-shadow: 0 4px 14px rgba(15, 23, 42, 0.05) !important;
    }
    html[data-theme="light"] .dashboard-user-name {
      color: #0f172a !important;
    }
    html[data-theme="light"] .dashboard-user-rate {
      color: #0284c7 !important;
    }
    html[data-theme="light"] .dashboard-risk-item {
      background: #ffffff !important;
      border: 1px solid #e2e8f0 !important;
    }
    html[data-theme="light"] .dashboard-risk-title {
      color: #0f172a !important;
    }
    html[data-theme="light"] .dashboard-risk-meta {
      color: #64748b !important;
    }

    /* 浅色模式：弹窗与组件深度美化 */
    html[data-theme="light"] .modal-content {
      background: #ffffff !important;
      border: 1px solid #e2e8f0 !important;
      border-radius: 16px !important;
      box-shadow: 0 20px 45px -10px rgba(15, 23, 42, 0.15), 0 0 0 1px rgba(0, 0, 0, 0.04) !important;
      color: #0f172a !important;
    }
    html[data-theme="light"] .modal-header {
      background: #ffffff !important;
      border-bottom: 1px solid #f1f5f9 !important;
      color: #0f172a !important;
    }
    html[data-theme="light"] .modal-title {
      color: #0f172a !important;
      font-weight: 800 !important;
    }
    html[data-theme="light"] .close-modal {
      background: #f1f5f9 !important;
      color: #64748b !important;
      border-radius: 50% !important;
      border: none !important;
      width: 32px !important;
      height: 32px !important;
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
    }
    html[data-theme="light"] .close-modal:hover {
      background: #e2e8f0 !important;
      color: #0f172a !important;
    }
    html[data-theme="light"] .modal-footer {
      background: #fafbfc !important;
      border-top: 1px solid #f1f5f9 !important;
    }
    html[data-theme="light"] .tabs {
      border-bottom: 1.5px solid #e2e8f0 !important;
    }
    html[data-theme="light"] .tab {
      color: #64748b !important;
      font-weight: 600 !important;
      border-radius: 8px 8px 0 0 !important;
      border-bottom: 2px solid transparent !important;
    }
    html[data-theme="light"] .tab:hover {
      color: #2563eb !important;
      background: rgba(37, 99, 235, 0.04) !important;
    }
    html[data-theme="light"] .tab.active {
      color: #2563eb !important;
      border-bottom-color: #2563eb !important;
      font-weight: 700 !important;
    }
    html[data-theme="light"] .form-control,
    html[data-theme="light"] .memo-input,
    html[data-theme="light"] textarea {
      background-color: #f8fafc !important;
      border: 1.5px solid #cbd5e1 !important;
      border-radius: 8px !important;
      color: #0f172a !important;
    }
    html[data-theme="light"] .form-control:focus,
    html[data-theme="light"] .memo-input:focus,
    html[data-theme="light"] textarea:focus {
      background-color: #ffffff !important;
      border-color: #2563eb !important;
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12) !important;
    }
    html[data-theme="light"] .excel-export-panel {
      background: linear-gradient(135deg, #f8faff 0%, #f0f5ff 100%) !important;
      border: 1.5px solid #dbeafe !important;
      border-radius: 14px !important;
    }
    html[data-theme="light"] .excel-export-panel h4 {
      color: #1e40af !important;
    }
    html[data-theme="light"] .excel-export-panel p {
      color: #64748b !important;
    }
    html[data-theme="light"] .excel-export-grid > label {
      color: #334155 !important;
      font-weight: 700 !important;
    }
    html[data-theme="light"] .excel-export-grid > label input,
    html[data-theme="light"] .excel-export-grid > label select {
      background: #ffffff !important;
      border: 1.5px solid #cbd5e1 !important;
      border-radius: 8px !important;
      color: #0f172a !important;
    }
    html[data-theme="light"] .excel-user-picker-heading {
      color: #334155 !important;
      font-weight: 700 !important;
    }
    html[data-theme="light"] .excel-selection-count {
      background: #e0e7ff !important;
      color: #4338ca !important;
    }
    html[data-theme="light"] .excel-user-picker {
      background: #ffffff !important;
      border: 1.5px solid #e2e8f0 !important;
      border-radius: 10px !important;
    }
    html[data-theme="light"] .excel-user-option {
      background: #f8fafc !important;
      border: 1.5px solid #e2e8f0 !important;
      border-radius: 8px !important;
      color: #1e293b !important;
    }
    html[data-theme="light"] .excel-user-option:hover {
      border-color: #3b82f6 !important;
      background: #ffffff !important;
    }
    html[data-theme="light"] .excel-user-option.selected {
      background: #eff6ff !important;
      border-color: #2563eb !important;
    }
    html[data-theme="light"] .excel-user-option-name {
      color: #0f172a !important;
    }
    html[data-theme="light"] .excel-user-option-meta {
      color: #64748b !important;
    }
    html[data-theme="light"] .daily-quick-add-box {
      background-color: #f8fafc !important;
      border: 1.5px dashed #cbd5e1 !important;
    }
    html[data-theme="light"] .daily-quick-add-title {
      color: #334155 !important;
    }
    html[data-theme="light"] .daily-quick-memo-input {
      background: #ffffff !important;
      border: 1.5px solid #cbd5e1 !important;
      color: #0f172a !important;
    }
    html[data-theme="light"] .daily-quick-memo-input:focus {
      border-color: #2563eb !important;
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12) !important;
    }
    html[data-theme="light"] .data-stats-card {
      background-color: #f8fafc !important;
      border: 1px solid #e2e8f0 !important;
      color: #334155 !important;
    }
    html[data-theme="light"] .task-assignee-panel {
      background: #f8fafc !important;
      border: 1.5px solid #e2e8f0 !important;
      border-radius: 12px !important;
    }
    html[data-theme="light"] .task-assignee-modes {
      background: #edf2f7 !important;
      border: 1px solid #e2e8f0 !important;
      border-radius: 999px !important;
    }
    html[data-theme="light"] .task-assignee-mode {
      color: #475569 !important;
    }
    html[data-theme="light"] .task-assignee-mode.active {
      background: #ffffff !important;
      color: #2563eb !important;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.08) !important;
    }
    html[data-theme="light"] .assignee-tag {
      background: #ffffff !important;
      border: 1.5px solid #e2e8f0 !important;
      color: #334155 !important;
      border-radius: 999px !important;
    }
    html[data-theme="light"] .assignee-tag:hover {
      border-color: #3b82f6 !important;
      background: #f0f7ff !important;
    }
    html[data-theme="light"] .assignee-tag.selected {
      background: #eff6ff !important;
      border-color: #2563eb !important;
      color: #1d4ed8 !important;
    }
    html[data-theme="light"] .user-management-item {
      background: #f8fafc !important;
      border: 1.5px solid #e2e8f0 !important;
      border-radius: 12px !important;
    }
    html[data-theme="light"] .user-field label {
      color: #475569 !important;
      font-weight: 600 !important;
    }
    html[data-theme="light"] .user-edit-grid input,
    html[data-theme="light"] .user-edit-grid select {
      background: #ffffff !important;
      border: 1.5px solid #cbd5e1 !important;
      border-radius: 6px !important;
      color: #0f172a !important;
    }
    html[data-theme="light"] .memo-text-editor {
      border: 1.5px solid #cbd5e1 !important;
      border-radius: 10px !important;
      overflow: hidden !important;
    }
    html[data-theme="light"] .memo-text-toolbar {
      background: #f8fafc !important;
      border-bottom: 1px solid #e2e8f0 !important;
    }
    html[data-theme="light"] .memo-text-tool {
      color: #475569 !important;
    }
    html[data-theme="light"] .memo-text-tool:hover {
      background: #edf2f7 !important;
      color: #2563eb !important;
    }
    html[data-theme="light"] .memo-text-separator {
      background: #e2e8f0 !important;
    }
    html[data-theme="light"] .markdown-preview {
      background: #f8fafc !important;
      border: 1.5px solid #cbd5e1 !important;
      border-radius: 10px !important;
      color: #1e293b !important;
    }
    html[data-theme="light"] .reminder-content {
      background: #ffffff !important;
      border: 1px solid #e2e8f0 !important;
      border-radius: 16px !important;
    }
    html[data-theme="light"] .reminder-item {
      background-color: #fffbeb !important;
      border: 1px solid #fef3c7 !important;
      border-left: 4px solid #f59e0b !important;
      border-radius: 10px !important;
    }
    html[data-theme="light"] .reminder-actions {
      background: #f8fafc !important;
      border-top: 1px solid #e2e8f0 !important;
    }

    /* 浅色模式：标记完成按钮组件 */
    html[data-theme="light"] .memo-title-completed {
      background: #f8fafc !important;
      border: 1.5px solid #cbd5e1 !important;
      color: #334155 !important;
      border-radius: 8px !important;
      font-weight: 600 !important;
      padding: 8px 14px !important;
      transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1) !important;
    }
    html[data-theme="light"] .memo-title-completed:hover {
      background: #eff6ff !important;
      border-color: #3b82f6 !important;
      color: #2563eb !important;
    }
    html[data-theme="light"] .memo-title-completed.is-completed,
    html[data-theme="light"] .memo-title-completed:has(input:checked) {
      background: rgba(16, 185, 129, 0.12) !important;
      border-color: #10b981 !important;
      color: #059669 !important;
      box-shadow: 0 2px 8px rgba(16, 185, 129, 0.16) !important;
    }
    html[data-theme="light"] .memo-title-completed input {
      accent-color: #10b981 !important;
    }

    /* 浅色模式：通用与功能按钮优雅提升 */
    html[data-theme="light"] .btn {
      border-radius: 8px !important;
      font-weight: 700 !important;
      transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1) !important;
    }
    html[data-theme="light"] .btn-primary {
      background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%) !important;
      color: #ffffff !important;
      border: none !important;
      box-shadow: 0 3px 10px rgba(37, 99, 235, 0.25) !important;
    }
    html[data-theme="light"] .btn-primary:hover {
      background: linear-gradient(135deg, #1d4ed8 0%, #1e40af 100%) !important;
      transform: translateY(-1px) !important;
      box-shadow: 0 5px 15px rgba(37, 99, 235, 0.35) !important;
    }
    html[data-theme="light"] .btn-secondary {
      background: #f1f5f9 !important;
      border: 1px solid #cbd5e1 !important;
      color: #334155 !important;
    }
    html[data-theme="light"] .btn-secondary:hover {
      background: #e2e8f0 !important;
      border-color: #94a3b8 !important;
      color: #0f172a !important;
      transform: translateY(-1px) !important;
    }
    html[data-theme="light"] .btn-success {
      background: linear-gradient(135deg, #10b981 0%, #059669 100%) !important;
      color: #ffffff !important;
      border: none !important;
      box-shadow: 0 3px 10px rgba(16, 185, 129, 0.25) !important;
    }
    html[data-theme="light"] .btn-success:hover {
      background: linear-gradient(135deg, #059669 0%, #047857 100%) !important;
      transform: translateY(-1px) !important;
      box-shadow: 0 5px 15px rgba(16, 185, 129, 0.35) !important;
    }
    html[data-theme="light"] .btn-danger {
      background: #ef4444 !important;
      border: 1px solid #dc2626 !important;
      color: #ffffff !important;
      box-shadow: 0 3px 10px rgba(239, 68, 68, 0.22) !important;
    }
    html[data-theme="light"] .btn-danger:hover {
      background: #dc2626 !important;
      transform: translateY(-1px) !important;
      box-shadow: 0 5px 15px rgba(239, 68, 68, 0.35) !important;
    }
    html[data-theme="light"] .btn-warning {
      background: #f59e0b !important;
      border: 1px solid #d97706 !important;
      color: #ffffff !important;
      box-shadow: 0 3px 10px rgba(245, 158, 11, 0.22) !important;
    }
    html[data-theme="light"] .btn-warning:hover {
      background: #d97706 !important;
      transform: translateY(-1px) !important;
      box-shadow: 0 5px 15px rgba(245, 158, 11, 0.35) !important;
    }
    html[data-theme="light"] .toolbar-btn-secondary {
      background: #f1f5f9 !important;
      border: 1px solid #cbd5e1 !important;
      color: #334155 !important;
    }
    html[data-theme="light"] .toolbar-btn-secondary:hover {
      background: #e2e8f0 !important;
      color: #0f172a !important;
    }
    html[data-theme="light"] .toolbar-btn-primary {
      background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%) !important;
      color: #ffffff !important;
      box-shadow: 0 2px 8px rgba(37, 99, 235, 0.25) !important;
      border: none !important;
    }
    html[data-theme="light"] .toolbar-btn-primary:hover {
      background: linear-gradient(135deg, #1d4ed8 0%, #1e40af 100%) !important;
      transform: translateY(-1px) !important;
      box-shadow: 0 4px 14px rgba(37, 99, 235, 0.35) !important;
    }
    html[data-theme="light"] .toolbar-btn-success {
      background: linear-gradient(135deg, #10b981 0%, #059669 100%) !important;
      color: #ffffff !important;
      box-shadow: 0 2px 8px rgba(16, 185, 129, 0.22) !important;
      border: none !important;
    }
    html[data-theme="light"] .toolbar-btn-success:hover {
      background: linear-gradient(135deg, #059669 0%, #047857 100%) !important;
      transform: translateY(-1px) !important;
      box-shadow: 0 4px 14px rgba(16, 185, 129, 0.35) !important;
    }
    html[data-theme="light"] .floating-btn {
      background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%) !important;
      color: #ffffff !important;
      box-shadow: 0 8px 24px -4px rgba(37, 99, 235, 0.4), 0 2px 6px rgba(0, 0, 0, 0.08) !important;
      border: 2px solid #ffffff !important;
    }
    html[data-theme="light"] .floating-btn:hover {
      transform: translateY(-3px) scale(1.06) !important;
      box-shadow: 0 12px 28px -4px rgba(37, 99, 235, 0.5), 0 4px 10px rgba(0, 0, 0, 0.12) !important;
    }
    html[data-theme="light"] .task-item {
      background: #ffffff !important;
      border: 1px solid #e2e8f0 !important;
      border-left-width: 4px !important;
      border-left-style: solid !important;
      border-radius: 12px !important;
      padding: 14px 16px !important;
      margin-bottom: 12px !important;
      box-shadow: 0 2px 8px -2px rgba(15, 23, 42, 0.04), 0 1px 3px rgba(15, 23, 42, 0.02) !important;
      transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1) !important;
    }
    html[data-theme="light"] .task-item:hover {
      background: #fbfcfe !important;
      border-color: #cbd5e1 !important;
      box-shadow: 0 8px 20px -4px rgba(15, 23, 42, 0.08) !important;
      transform: translateY(-1px) !important;
    }
    html[data-theme="light"] .task-title {
      color: #0f172a !important;
      font-weight: 700 !important;
      font-size: 0.96rem !important;
    }
    html[data-theme="light"] .task-due {
      color: #64748b !important;
      font-size: 0.82rem !important;
      font-weight: 500 !important;
    }
    html[data-theme="light"] .task-content {
      color: #334155 !important;
      font-size: 0.88rem !important;
      line-height: 1.55 !important;
    }
    html[data-theme="light"] .ops-card {
      background: #ffffff !important;
      border: 1px solid #e2e8f0 !important;
      border-radius: 14px !important;
      padding: 16px !important;
      box-shadow: 0 2px 8px rgba(15, 23, 42, 0.04) !important;
    }
    html[data-theme="light"] .ops-card-title {
      color: #64748b !important;
      font-weight: 700 !important;
    }
    html[data-theme="light"] .ops-card-value {
      color: #0f172a !important;
      font-weight: 800 !important;
    }
    html[data-theme="light"] .ops-card-subtitle {
      color: #64748b !important;
    }
    html[data-theme="light"] .ops-section {
      background: #ffffff !important;
      border: 1px solid #e2e8f0 !important;
      border-radius: 14px !important;
      padding: 18px !important;
      box-shadow: 0 2px 8px rgba(15, 23, 42, 0.03) !important;
    }
    html[data-theme="light"] .ops-section h4 {
      color: #0f172a !important;
      font-weight: 700 !important;
    }
    html[data-theme="light"] .ops-disk-item {
      background: #f8fafc !important;
      border: 1px solid #e2e8f0 !important;
      border-radius: 10px !important;
    }
    html[data-theme="light"] .ops-disk-top {
      color: #0f172a !important;
    }
    html[data-theme="light"] .ops-progress {
      background: #e2e8f0 !important;
    }
    html[data-theme="light"] .ops-info-row {
      background: #f8fafc !important;
      border: 1px solid #e2e8f0 !important;
      border-radius: 8px !important;
      color: #334155 !important;
    }
    html[data-theme="light"] .ops-info-row strong {
      color: #0f172a !important;
    }
    html[data-theme="light"] .ops-note-list {
      color: #64748b !important;
    }
    html[data-theme="light"] .task-btn {
      border-radius: 6px !important;
      font-weight: 600 !important;
      padding: 5px 10px !important;
      border: 1px solid transparent !important;
      transition: all 0.2s ease !important;
    }
    html[data-theme="light"] .task-btn-complete {
      background: rgba(16, 185, 129, 0.12) !important;
      color: #059669 !important;
      border-color: rgba(16, 185, 129, 0.25) !important;
    }
    html[data-theme="light"] .task-btn-complete:hover {
      background: #10b981 !important;
      color: #ffffff !important;
    }
    html[data-theme="light"] .task-btn-edit {
      background: rgba(37, 99, 235, 0.1) !important;
      color: #2563eb !important;
      border-color: rgba(37, 99, 235, 0.25) !important;
    }
    html[data-theme="light"] .task-btn-edit:hover {
      background: #2563eb !important;
      color: #ffffff !important;
    }
    html[data-theme="light"] .task-btn-delete {
      background: rgba(239, 68, 68, 0.1) !important;
      color: #dc2626 !important;
      border-color: rgba(239, 68, 68, 0.25) !important;
    }
    html[data-theme="light"] .task-btn-delete:hover {
      background: #ef4444 !important;
      color: #ffffff !important;
    }
    html[data-theme="light"] .user-save-btn {
      background: rgba(16, 185, 129, 0.12) !important;
      color: #059669 !important;
      border-color: rgba(16, 185, 129, 0.25) !important;
    }
    html[data-theme="light"] .user-save-btn:hover {
      background: #10b981 !important;
      color: #ffffff !important;
    }
    html[data-theme="light"] .user-delete-btn:disabled {
      background: #f1f5f9 !important;
      color: #94a3b8 !important;
      border-color: #e2e8f0 !important;
      opacity: 0.6 !important;
      cursor: not-allowed !important;
    }
    html[data-theme="light"] .reminder-header {
      background: #ffffff !important;
      border-bottom: 1px solid #f1f5f9 !important;
      color: #0f172a !important;
    }
    html[data-theme="light"] .close-reminder {
      background: #f1f5f9 !important;
      color: #64748b !important;
      border-radius: 50% !important;
      border: none !important;
      width: 32px !important;
      height: 32px !important;
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
    }
    html[data-theme="light"] .close-reminder:hover {
      background: #e2e8f0 !important;
      color: #0f172a !important;
    }
    html[data-theme="light"] .color-option.selected {
      border: 2px solid #0f172a !important;
      box-shadow: 0 0 0 2px #ffffff, 0 2px 8px rgba(0, 0, 0, 0.2) !important;
      transform: scale(1.15) !important;
    }

    /* 浅色模式：登录界面（纯静态、零光效、零动效） */
    html[data-theme="light"] #serverLoginOverlay {
      background: #f1f5f9 !important;
    }
    html[data-theme="light"] .server-login-container {
      background: #ffffff !important;
      border: 1px solid #e2e8f0 !important;
      box-shadow: 0 15px 35px rgba(15, 23, 42, 0.08) !important;
    }
    html[data-theme="light"] .server-login-brand {
      background: #1e3a8a !important;
      border-right: none !important;
    }
    html[data-theme="light"] .server-login-form-area {
      background: #ffffff !important;
    }
    html[data-theme="light"] .server-auth-header-text h2 {
      color: #0f172a !important;
    }
    html[data-theme="light"] .server-auth-header-text p {
      color: #64748b !important;
    }
    html[data-theme="light"] .server-auth-tabs {
      background: #f1f5f9 !important;
      border: 1px solid #e2e8f0 !important;
    }
    html[data-theme="light"] .server-auth-tabs button {
      color: #64748b !important;
    }
    html[data-theme="light"] .server-auth-tabs button.active {
      background: #ffffff !important;
      color: #0f172a !important;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1) !important;
    }
    html[data-theme="light"] .server-form-field label {
      color: #334155 !important;
    }
    html[data-theme="light"] .server-input-box,
    html[data-theme="light"] .server-select-box {
      background: #f8fafc !important;
      border: 1.5px solid #e2e8f0 !important;
      border-radius: 10px !important;
    }
    html[data-theme="light"] .server-input-box:focus-within,
    html[data-theme="light"] .server-select-box:focus-within {
      background: #ffffff !important;
      border-color: #2563eb !important;
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12) !important;
    }
    html[data-theme="light"] .server-input-box input,
    html[data-theme="light"] .server-select-box select {
      background: transparent !important;
      border: 0 !important;
      color: #0f172a !important;
      outline: none !important;
      box-shadow: none !important;
    }
    html[data-theme="light"] .server-input-box input:-webkit-autofill,
    html[data-theme="light"] .server-input-box input:-webkit-autofill:hover,
    html[data-theme="light"] .server-input-box input:-webkit-autofill:focus,
    html[data-theme="light"] .server-input-box input:-webkit-autofill:active {
      -webkit-text-fill-color: #0f172a !important;
      -webkit-box-shadow: 0 0 0 1000px #f8fafc inset !important;
      box-shadow: 0 0 0 1000px #f8fafc inset !important;
      transition: background-color 5000s ease-in-out 0s !important;
    }
    html[data-theme="light"] .server-remember-row {
      color: #475569 !important;
    }
    html[data-theme="light"] .server-form-footer {
      border-top-color: #f1f5f9 !important;
      color: #94a3b8 !important;
    }

    /* ========================================================
       2. 深色模式 (Dark Mode) - 深度适配所有弹窗与面板
       ======================================================== */
    html[data-theme="dark"] body {
      background: radial-gradient(circle at 50% 0%, rgba(59, 130, 246, 0.08) 0%, transparent 60%),
                  radial-gradient(circle at 10% 40%, rgba(99, 102, 241, 0.05) 0%, transparent 40%),
                  #080c14 !important;
      color: #f1f5f9 !important;
    }
    html[data-theme="dark"] header.app-topbar {
      background: rgba(11, 16, 28, 0.88) !important;
      backdrop-filter: blur(16px) !important;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08) !important;
      color: #f8fafc !important;
      box-shadow: 0 4px 24px rgba(0, 0, 0, 0.6) !important;
    }
    html[data-theme="dark"] .topbar-user-badge {
      background: rgba(255, 255, 255, 0.08) !important;
      border: 1px solid rgba(255, 255, 255, 0.12) !important;
      color: #e2e8f0 !important;
    }
    html[data-theme="dark"] .topbar-nav {
      background: #141d33 !important;
      border: 1px solid rgba(255, 255, 255, 0.08) !important;
    }
    html[data-theme="dark"] .topbar-nav .nav-button {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .topbar-nav .nav-button:hover {
      background: rgba(255, 255, 255, 0.1) !important;
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .topbar-nav .current-period {
      color: #f8fafc !important;
      font-weight: 700 !important;
    }
    html[data-theme="dark"] .topbar-nav .today-btn {
      background: #3b82f6 !important;
      color: #ffffff !important;
      box-shadow: 0 2px 8px rgba(59, 130, 246, 0.35) !important;
    }
    html[data-theme="dark"] .topbar-nav .today-btn:hover {
      background: #2563eb !important;
      color: #ffffff !important;
    }
    html[data-theme="dark"] .topbar-member-selector {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .topbar-member-selector select {
      background: #141d33 !important;
      border: 1px solid rgba(255, 255, 255, 0.1) !important;
      color: #f1f5f9 !important;
    }
    html[data-theme="dark"] .topbar-theme-toggle,
    html[data-theme="dark"] .topbar-logout-btn {
      background: #141d33 !important;
      border: 1px solid rgba(255, 255, 255, 0.1) !important;
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .topbar-theme-toggle:hover,
    html[data-theme="dark"] .topbar-logout-btn:hover {
      background: #1e2b48 !important;
      color: #f8fafc !important;
    }

    /* 深色模式：工作台副工具栏 (Layer 1) */
    html[data-theme="dark"] .toolbar.workspace-subbar {
      background: rgba(14, 21, 37, 0.85) !important;
      backdrop-filter: blur(12px) !important;
      border: 1px solid rgba(255, 255, 255, 0.07) !important;
      border-radius: 12px !important;
      box-shadow: 0 4px 18px rgba(0, 0, 0, 0.4) !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
      width: 100% !important;
      box-sizing: border-box !important;
    }
    html[data-theme="dark"] .search-container {
      background: #0b1120 !important;
      border: 1.5px solid rgba(255, 255, 255, 0.1) !important;
      border-radius: 8px !important;
    }
    html[data-theme="dark"] .search-container:focus-within {
      border-color: #3b82f6 !important;
      box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.25) !important;
    }
    html[data-theme="dark"] .search-input {
      background: transparent !important;
      border: none !important;
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .search-icon {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .month-count-selector {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .month-count-selector select {
      background: #0b1120 !important;
      border: 1.5px solid rgba(255, 255, 255, 0.1) !important;
      color: #f1f5f9 !important;
      color-scheme: dark !important;
      border-radius: 8px !important;
    }

    /* 深色模式：日历主卡片 (Layer 2 稍亮蓝灰承载卡片 + 顶光反射) */
    html[data-theme="dark"] .month-calendar {
      background: linear-gradient(180deg, #131d33 0%, #0f172a 100%) !important;
      border: 1px solid rgba(255, 255, 255, 0.08) !important;
      border-top: 1px solid rgba(255, 255, 255, 0.15) !important;
      border-radius: 16px !important;
      box-shadow: 0 16px 40px -8px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(255, 255, 255, 0.04) !important;
    }
    html[data-theme="dark"] .month-header {
      color: #f8fafc !important;
      border-bottom: 1px solid rgba(255, 255, 255, 0.07) !important;
    }
    html[data-theme="dark"] .month-title {
      color: #f8fafc !important;
      font-weight: 800 !important;
      font-size: 1.35rem !important;
      text-shadow: 0 2px 4px rgba(0, 0, 0, 0.3) !important;
    }
    html[data-theme="dark"] .stat-item {
      background: #141f36 !important;
      border: 1px solid rgba(255, 255, 255, 0.08) !important;
      color: #cbd5e1 !important;
      font-weight: 700 !important;
      border-radius: 999px !important;
    }
    html[data-theme="dark"] .stat-item.total {
      color: #60a5fa !important;
      background: rgba(37, 99, 235, 0.16) !important;
      border-color: rgba(37, 99, 235, 0.35) !important;
    }
    html[data-theme="dark"] .stat-item.completed {
      color: #34d399 !important;
      background: rgba(16, 185, 129, 0.16) !important;
      border-color: rgba(16, 185, 129, 0.35) !important;
    }
    html[data-theme="dark"] .stat-item.pending {
      color: #f87171 !important;
      background: rgba(239, 68, 68, 0.16) !important;
      border-color: rgba(239, 68, 68, 0.35) !important;
    }
    html[data-theme="dark"] .stat-item.active {
      box-shadow: 0 0 10px rgba(59, 130, 246, 0.4) !important;
      border-color: #3b82f6 !important;
    }
    html[data-theme="dark"] .weekdays div {
      background: #0b1120 !important;
      color: #94a3b8 !important;
      font-weight: 700 !important;
      border-radius: 6px !important;
    }

    /* 深色模式：日历单元格 (Layer 3 内凹沉浸网格 + 实线细描边) */
    html[data-theme="dark"] .calendar-day {
      background-color: #0b1120 !important;
      border: 1px solid rgba(255, 255, 255, 0.05) !important;
      border-radius: 8px !important;
      transition: all 0.15s ease !important;
    }
    html[data-theme="dark"] .calendar-day:hover {
      background-color: #16223b !important;
      border-color: rgba(59, 130, 246, 0.5) !important;
      transform: translateY(-1px) !important;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.4) !important;
    }
    html[data-theme="dark"] .calendar-day .day-number {
      color: #f8fafc !important;
      font-weight: 600 !important;
      font-size: 0.92rem !important;
      display: flex !important;
      align-items: center !important;
      justify-content: space-between !important;
      width: 100% !important;
    }
    html[data-theme="dark"] .calendar-day .day-add {
      background: rgba(59, 130, 246, 0.2) !important;
      color: #93c5fd !important;
    }
    html[data-theme="dark"] .calendar-day:hover .day-add {
      opacity: 1;
    }
    html[data-theme="dark"] .calendar-day .day-add:hover {
      background: #3b82f6 !important;
      color: #ffffff !important;
      transform: scale(1.15);
    }
    html[data-theme="dark"] #dailyDetailList .empty-state:hover {
      background: rgba(59, 130, 246, 0.12);
    }
    html[data-theme="dark"] .calendar-day.other-month {
      background-color: #0b1322 !important;
      opacity: 1 !important;
      border: 1px dashed rgba(148, 163, 184, 0.16) !important;
    }
    html[data-theme="dark"] .calendar-day.other-month .day-number-text {
      color: #64748b !important;
    }
    html[data-theme="dark"] .calendar-day.other-month .day-memo-item {
      opacity: 0.86;
    }
    html[data-theme="dark"] .calendar-day.other-month .day-memo-item:hover {
      opacity: 1;
    }
    html[data-theme="dark"] .calendar-day.today {
      background: rgba(37, 99, 235, 0.16) !important;
      border: 1.5px solid #3b82f6 !important;
      box-shadow: inset 0 0 12px rgba(59, 130, 246, 0.2), 0 0 16px rgba(59, 130, 246, 0.25) !important;
    }

    /* 深色模式：备忘录卡片项 (Layer 4 精致悬浮微卡) */
    html[data-theme="dark"] .day-memo-item {
      background-color: #17243c !important;
      border: 1px solid rgba(255, 255, 255, 0.08) !important;
      border-left: 3.5px solid var(--memo-color, #3b82f6) !important;
      border-radius: 6px !important;
      color: #e2e8f0 !important;
      font-weight: 400 !important;
      font-size: 0.8125rem !important;
      line-height: 1.38 !important;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.25) !important;
      transition: all 0.15s ease !important;
    }
    html[data-theme="dark"] .day-memo-item:hover {
      background-color: #213254 !important;
      border-color: rgba(255, 255, 255, 0.18) !important;
      color: #ffffff !important;
      transform: translateY(-1px) !important;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.45) !important;
    }
    html[data-theme="dark"] .day-memo-item.completed {
      background-color: #0f1828 !important;
      color: #64748b !important;
      font-weight: 400 !important;
      text-decoration: line-through !important;
      text-decoration-thickness: 1px !important;
      text-decoration-color: rgba(100, 116, 139, 0.75) !important;
      border-color: rgba(255, 255, 255, 0.03) !important;
      opacity: 0.65 !important;
    }
    html[data-theme="dark"] .memo-count {
      background: #162035 !important;
      color: #94a3b8 !important;
      border: 1px solid rgba(255, 255, 255, 0.08) !important;
      border-radius: 999px !important;
      font-weight: 600 !important;
      font-size: 0.72rem !important;
    }

    /* 深色模式：团队完成竞赛榜 (Layer 2 高阶质感) */
    html[data-theme="dark"] .team-leaderboard {
      background: linear-gradient(180deg, #131d33 0%, #0f172a 100%) !important;
      border: 1px solid rgba(255, 255, 255, 0.08) !important;
      border-top: 1px solid rgba(255, 255, 255, 0.14) !important;
      box-shadow: 0 16px 40px -8px rgba(0, 0, 0, 0.7) !important;
      border-radius: 16px !important;
      color: #f1f5f9 !important;
    }
    html[data-theme="dark"] .leaderboard-header h2 {
      color: #f8fafc !important;
      font-weight: 800 !important;
    }
    html[data-theme="dark"] .leaderboard-header p {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .leaderboard-kicker {
      color: #a5b4fc !important;
      background: rgba(99, 102, 241, 0.16) !important;
      border: 1px solid rgba(99, 102, 241, 0.3) !important;
      border-radius: 999px !important;
      padding: 3px 12px !important;
      width: fit-content !important;
    }
    html[data-theme="dark"] .leaderboard-champion {
      background: rgba(245, 158, 11, 0.12) !important;
      border: 1px solid rgba(245, 158, 11, 0.3) !important;
      color: #fef3c7 !important;
      border-radius: 14px !important;
    }
    html[data-theme="dark"] .leaderboard-champion .champion-label {
      color: #fcd34d !important;
    }
    html[data-theme="dark"] .leaderboard-champion strong {
      color: #fef3c7 !important;
    }
    html[data-theme="dark"] .leaderboard-champion .champion-crown {
      background: rgba(245, 158, 11, 0.25) !important;
      border: 1px solid rgba(245, 158, 11, 0.4) !important;
    }
    html[data-theme="dark"] .leaderboard-card {
      background: #141e34 !important;
      border: 1px solid rgba(255, 255, 255, 0.07) !important;
      color: #f1f5f9 !important;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35) !important;
      border-radius: 14px !important;
    }
    html[data-theme="dark"] .leaderboard-card:hover {
      background: #192642 !important;
      border-color: rgba(59, 130, 246, 0.45) !important;
      transform: translateY(-2px) !important;
      box-shadow: 0 12px 28px rgba(0, 0, 0, 0.55) !important;
    }
    html[data-theme="dark"] .leaderboard-card.rank-1 {
      background: linear-gradient(145deg, #18233c 60%, rgba(245, 158, 11, 0.16) 100%) !important;
      border: 1.5px solid rgba(245, 158, 11, 0.45) !important;
    }
    html[data-theme="dark"] .leaderboard-name {
      color: #f8fafc !important;
      font-weight: 700 !important;
    }
    html[data-theme="dark"] .leaderboard-role {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .leaderboard-rate {
      color: #60a5fa !important;
      font-weight: 800 !important;
    }
    html[data-theme="dark"] .leaderboard-card.is-complete .leaderboard-rate {
      color: #34d399 !important;
    }
    html[data-theme="dark"] .leaderboard-bar {
      background: rgba(255, 255, 255, 0.08) !important;
      height: 7px !important;
    }
    html[data-theme="dark"] .leaderboard-bar-fill {
      background: linear-gradient(90deg, #3b82f6, #6366f1) !important;
      box-shadow: 0 0 10px rgba(59, 130, 246, 0.3) !important;
    }
    html[data-theme="dark"] .leaderboard-card.is-complete .leaderboard-bar-fill {
      background: linear-gradient(90deg, #10b981, #34d399) !important;
      box-shadow: 0 0 14px rgba(16, 185, 129, 0.45) !important;
    }
    html[data-theme="dark"] .leaderboard-stats {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .leaderboard-empty {
      background: #0d131f !important;
      border: 1px dashed rgba(255, 255, 255, 0.1) !important;
      color: #94a3b8 !important;
    }

    /* 深色模式：研发大屏 (Dashboard - Cyber Data Screen) */
    html[data-theme="dark"] .dashboard-page {
      background: radial-gradient(circle at 10% 8%, rgba(14, 165, 233, 0.16) 0%, transparent 45%),
                  radial-gradient(circle at 92% 12%, rgba(99, 102, 241, 0.14) 0%, transparent 45%),
                  radial-gradient(circle at 50% 95%, rgba(20, 184, 166, 0.08) 0%, transparent 50%),
                  linear-gradient(180deg, #090e1a 0%, #0d1527 100%) !important;
      border: 1px solid rgba(56, 189, 248, 0.2) !important;
      box-shadow: 0 20px 60px rgba(0, 0, 0, 0.7), inset 0 1px 0 rgba(255, 255, 255, 0.06) !important;
      color: #f1f5f9 !important;
    }
    html[data-theme="dark"] .dashboard-page::before {
      background-image: linear-gradient(rgba(56, 189, 248, 0.04) 1px, transparent 1px),
                        linear-gradient(90deg, rgba(56, 189, 248, 0.04) 1px, transparent 1px) !important;
      mask-image: linear-gradient(to bottom, rgba(0, 0, 0, 0.8), rgba(0, 0, 0, 0.08)) !important;
    }
    html[data-theme="dark"] .dashboard-hero {
      background: linear-gradient(135deg, rgba(15, 23, 42, 0.95) 0%, rgba(26, 38, 64, 0.90) 100%) !important;
      border: 1px solid rgba(56, 189, 248, 0.22) !important;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5) !important;
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .dashboard-hero::before {
      background: linear-gradient(180deg, #38bdf8, #818cf8) !important;
    }
    html[data-theme="dark"] .dashboard-hero::after {
      background: radial-gradient(circle, rgba(56, 189, 248, 0.15), transparent 64%) !important;
    }
    html[data-theme="dark"] .dashboard-kicker {
      color: #38bdf8 !important;
      text-shadow: 0 0 12px rgba(56, 189, 248, 0.4);
    }
    html[data-theme="dark"] .kicker-pulse-dot {
      background: #38bdf8 !important;
      box-shadow: 0 0 8px rgba(56, 189, 248, 0.8) !important;
    }
    html[data-theme="dark"] #dashboardTitle {
      color: #ffffff !important;
      font-weight: 850 !important;
      text-shadow: 0 2px 10px rgba(0, 0, 0, 0.5);
    }
    html[data-theme="dark"] #dashboardSubtitle {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .dashboard-actions .btn-secondary {
      background: rgba(30, 41, 59, 0.85) !important;
      border: 1px solid rgba(255, 255, 255, 0.12) !important;
      color: #e2e8f0 !important;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35) !important;
    }
    html[data-theme="dark"] .dashboard-actions .btn-secondary:hover {
      background: rgba(45, 60, 88, 0.95) !important;
      border-color: rgba(56, 189, 248, 0.45) !important;
      color: #ffffff !important;
    }
    html[data-theme="dark"] .dashboard-actions .btn-primary {
      background: linear-gradient(135deg, #0284c7, #2563eb) !important;
      border: 1px solid rgba(56, 189, 248, 0.5) !important;
      color: #ffffff !important;
      box-shadow: 0 4px 16px rgba(2, 132, 199, 0.4) !important;
    }
    html[data-theme="dark"] .dashboard-card {
      background: rgba(15, 23, 42, 0.85) !important;
      border: 1px solid rgba(255, 255, 255, 0.08) !important;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45) !important;
      backdrop-filter: blur(12px) !important;
    }
    html[data-theme="dark"] .dashboard-card-title {
      border-bottom: 1px solid rgba(255, 255, 255, 0.08) !important;
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .dashboard-card-title span {
      color: #ffffff !important;
    }
    html[data-theme="dark"] .dashboard-card-title i {
      color: #38bdf8 !important;
    }
    html[data-theme="dark"] .dashboard-card-title small {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .dashboard-metric {
      background: rgba(15, 23, 42, 0.85) !important;
      border: 1px solid rgba(255, 255, 255, 0.08) !important;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.4) !important;
      color: #f1f5f9 !important;
    }
    html[data-theme="dark"] .dashboard-metric:hover {
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55), 0 0 16px rgba(56, 189, 248, 0.15) !important;
      border-color: rgba(56, 189, 248, 0.3) !important;
    }
    html[data-theme="dark"] .dashboard-metric-label {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .dashboard-metric-value {
      color: #ffffff !important;
      font-weight: 900 !important;
      text-shadow: 0 2px 8px rgba(0, 0, 0, 0.4);
    }
    html[data-theme="dark"] .dashboard-user-row {
      background: rgba(20, 30, 52, 0.65) !important;
      border: 1px solid rgba(255, 255, 255, 0.06) !important;
      color: #f1f5f9 !important;
    }
    html[data-theme="dark"] .dashboard-user-row:hover {
      background: rgba(30, 46, 78, 0.9) !important;
      border-color: rgba(56, 189, 248, 0.4) !important;
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35) !important;
    }
    html[data-theme="dark"] .dashboard-user-name {
      color: #ffffff !important;
      font-weight: 800 !important;
    }
    html[data-theme="dark"] .dashboard-user-rate {
      color: #38bdf8 !important;
    }
    html[data-theme="dark"] .dashboard-risk-item {
      background: rgba(22, 27, 44, 0.7) !important;
      border: 1px solid rgba(255, 255, 255, 0.08) !important;
      border-left: 4px solid #f59e0b !important;
      color: #f1f5f9 !important;
    }
    html[data-theme="dark"] .dashboard-risk-item:hover {
      background: rgba(30, 38, 62, 0.9) !important;
      box-shadow: 0 4px 18px rgba(0, 0, 0, 0.4) !important;
    }
    html[data-theme="dark"] .dashboard-risk-item.risk-danger {
      background: linear-gradient(135deg, rgba(88, 20, 32, 0.7) 0%, rgba(35, 14, 22, 0.8) 100%) !important;
      border: 1px solid rgba(244, 63, 94, 0.35) !important;
      border-left: 4px solid #f43f5e !important;
    }
    html[data-theme="dark"] .dashboard-risk-item.risk-warning {
      background: linear-gradient(135deg, rgba(78, 42, 12, 0.6) 0%, rgba(30, 20, 12, 0.7) 100%) !important;
      border: 1px solid rgba(245, 158, 11, 0.35) !important;
      border-left: 4px solid #f59e0b !important;
    }
    html[data-theme="dark"] .dashboard-risk-item.risk-muted {
      background: rgba(20, 29, 47, 0.6) !important;
      border: 1px solid rgba(148, 163, 184, 0.2) !important;
      border-left: 4px solid #94a3b8 !important;
    }
    html[data-theme="dark"] .dashboard-risk-title {
      color: #ffffff !important;
      font-weight: 750 !important;
    }
    html[data-theme="dark"] .dashboard-risk-meta {
      color: #cbd5e1 !important;
    }

    /* 深色模式：所有弹窗全量深度适配 (Layer 4 浮层高阶质感) */
    html[data-theme="dark"] .modal-content {
      background-color: #111a2e !important;
      border: 1px solid rgba(255, 255, 255, 0.1) !important;
      border-top: 1px solid rgba(255, 255, 255, 0.18) !important;
      color: #f8fafc !important;
      box-shadow: 0 25px 70px rgba(0, 0, 0, 0.85) !important;
    }
    html[data-theme="dark"] .modal-header {
      background: #0f172a !important;
      border-bottom: 1px solid #1e293b !important;
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .modal-title {
      color: #f8fafc !important;
      font-weight: 800 !important;
    }
    html[data-theme="dark"] .close-modal {
      background: #1e293b !important;
      color: #94a3b8 !important;
      border: 1px solid #334155 !important;
      border-radius: 50% !important;
      width: 32px !important;
      height: 32px !important;
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
    }
    html[data-theme="dark"] .close-modal:hover {
      background: #334155 !important;
      color: #ffffff !important;
    }
    html[data-theme="dark"] .modal-footer {
      background-color: #090d16 !important;
      border-top: 1px solid #1e293b !important;
    }
    html[data-theme="dark"] .tabs {
      border-bottom-color: #1e293b !important;
    }
    html[data-theme="dark"] .tab {
      color: #94a3b8 !important;
      border-radius: 8px 8px 0 0 !important;
      border-bottom: 2px solid transparent !important;
    }
    html[data-theme="dark"] .tab:hover {
      color: #f8fafc !important;
      background: rgba(255, 255, 255, 0.05) !important;
    }
    html[data-theme="dark"] .tab.active {
      color: #38bdf8 !important;
      border-bottom-color: #38bdf8 !important;
      font-weight: 700 !important;
    }

    /* 表单与输入框全量适配深色模式 */
    html[data-theme="dark"] .form-control,
    html[data-theme="dark"] .memo-input,
    html[data-theme="dark"] textarea,
    html[data-theme="dark"] select,
    html[data-theme="dark"] input[type="text"],
    html[data-theme="dark"] input[type="date"],
    html[data-theme="dark"] input[type="time"],
    html[data-theme="dark"] input[type="month"],
    html[data-theme="dark"] input[type="datetime-local"] {
      background-color: #141b2d !important;
      border: 1.5px solid #28354f !important;
      border-radius: 8px !important;
      color: #f8fafc !important;
      color-scheme: dark !important;
    }
    html[data-theme="dark"] .form-control:focus,
    html[data-theme="dark"] .memo-input:focus,
    html[data-theme="dark"] textarea:focus,
    html[data-theme="dark"] input:focus {
      background-color: #0b0f19 !important;
      border-color: #3b82f6 !important;
      box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.22) !important;
    }
    html[data-theme="dark"] .form-group label {
      color: #cbd5e1 !important;
      font-weight: 600 !important;
    }

    /* 深色模式：功能面板 - 数据管理 (Excel 导出面板深度适配) */
    html[data-theme="dark"] .excel-export-panel {
      background: #141b2d !important;
      border: 1.5px solid #28354f !important;
      border-radius: 14px !important;
    }
    html[data-theme="dark"] .excel-export-panel h4 {
      color: #60a5fa !important;
    }
    html[data-theme="dark"] .excel-export-panel p {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .excel-export-grid > label {
      color: #cbd5e1 !important;
    }
    html[data-theme="dark"] .excel-export-grid > label input,
    html[data-theme="dark"] .excel-export-grid > label select {
      background: #0f172a !important;
      border: 1.5px solid #28354f !important;
      color: #f8fafc !important;
      color-scheme: dark !important;
    }
    html[data-theme="dark"] .excel-user-picker-heading {
      color: #cbd5e1 !important;
    }
    html[data-theme="dark"] .excel-selection-count {
      background: rgba(59, 130, 246, 0.2) !important;
      color: #93c5fd !important;
    }
    html[data-theme="dark"] .excel-user-picker {
      background: #0b0f19 !important;
      border: 1.5px solid #1e293b !important;
      border-radius: 10px !important;
    }
    html[data-theme="dark"] .excel-user-option {
      background: #141b2d !important;
      border: 1px solid #28354f !important;
      color: #f1f5f9 !important;
      border-radius: 8px !important;
    }
    html[data-theme="dark"] .excel-user-option:hover {
      border-color: #3b82f6 !important;
      background: #1a233a !important;
    }
    html[data-theme="dark"] .excel-user-option.selected {
      background: rgba(37, 99, 235, 0.25) !important;
      border-color: #3b82f6 !important;
    }
    html[data-theme="dark"] .excel-user-option-name {
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .excel-user-option-meta {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .excel-user-picker-empty {
      color: #64748b !important;
    }

    /* 深色模式：功能面板 - 任务发布 (接收人选择器与说明) */
    html[data-theme="dark"] .task-assignee-panel {
      background: #141b2d !important;
      border: 1.5px solid #28354f !important;
      border-radius: 12px !important;
    }
    html[data-theme="dark"] .task-assignee-modes {
      background: #0b0f19 !important;
      border: 1px solid #1e293b !important;
      border-radius: 999px !important;
    }
    html[data-theme="dark"] .task-assignee-mode {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .task-assignee-mode.active {
      background: #2563eb !important;
      color: #ffffff !important;
      box-shadow: 0 2px 6px rgba(37, 99, 235, 0.35) !important;
    }
    html[data-theme="dark"] .task-assignee-summary {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .assignee-tag {
      background: #0f172a !important;
      border: 1.5px solid #28354f !important;
      color: #e2e8f0 !important;
      border-radius: 999px !important;
    }
    html[data-theme="dark"] .assignee-tag:hover {
      border-color: #3b82f6 !important;
      background: #1a233a !important;
    }
    html[data-theme="dark"] .assignee-tag.selected {
      background: rgba(37, 99, 235, 0.3) !important;
      border-color: #3b82f6 !important;
      color: #93c5fd !important;
    }
    html[data-theme="dark"] .task-publish-info,
    html[data-theme="dark"] .export-info {
      background: #141b2d !important;
      border: 1px solid #28354f !important;
      color: #94a3b8 !important;
      border-radius: 10px !important;
    }
    html[data-theme="dark"] .task-publish-info h4,
    html[data-theme="dark"] .export-info h4 {
      color: #f8fafc !important;
    }

    /* 深色模式：功能面板 - 人员管理 */
    html[data-theme="dark"] .user-management-item {
      background: #141b2d !important;
      border: 1.5px solid #28354f !important;
      border-radius: 12px !important;
    }
    html[data-theme="dark"] .user-field label {
      color: #cbd5e1 !important;
    }
    html[data-theme="dark"] .user-edit-grid input,
    html[data-theme="dark"] .user-edit-grid select {
      background: #0b0f19 !important;
      border: 1.5px solid #28354f !important;
      color: #f8fafc !important;
      color-scheme: dark !important;
    }
    html[data-theme="dark"] .user-edit-grid input:disabled,
    html[data-theme="dark"] .user-edit-grid select:disabled {
      background: #080c14 !important;
      color: #64748b !important;
      border-color: #1e293b !important;
    }
    html[data-theme="dark"] .user-management-meta {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .user-management-current {
      background: rgba(59, 130, 246, 0.2) !important;
      color: #93c5fd !important;
    }

    /* 深色模式：功能面板 - 运维监控 */
    html[data-theme="dark"] .ops-card {
      background: #141b2d !important;
      border: 1px solid #28354f !important;
      border-radius: 12px !important;
    }
    html[data-theme="dark"] .ops-card-title {
      color: #cbd5e1 !important;
    }
    html[data-theme="dark"] .ops-card-value {
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .ops-card-subtitle {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .ops-section {
      background: #141b2d !important;
      border: 1px solid #28354f !important;
      border-radius: 12px !important;
    }
    html[data-theme="dark"] .ops-section h4 {
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .ops-disk-item {
      background: #0f172a !important;
      border: 1px solid #1e293b !important;
      border-radius: 10px !important;
    }
    html[data-theme="dark"] .ops-disk-top {
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .ops-progress {
      background: #1e293b !important;
    }
    html[data-theme="dark"] .ops-info-row {
      background: #0f172a !important;
      border: 1px solid #1e293b !important;
      border-radius: 8px !important;
      color: #cbd5e1 !important;
    }
    html[data-theme="dark"] .ops-info-row strong {
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .ops-note-list {
      color: #94a3b8 !important;
    }

    /* 深色模式：备忘录编辑弹窗 Markdown 编辑器 */
    html[data-theme="dark"] .memo-text-editor {
      border: 1.5px solid #28354f !important;
      border-radius: 10px !important;
      background: #0b0f19 !important;
      overflow: hidden !important;
    }
    html[data-theme="dark"] .memo-text-toolbar {
      background: #141b2d !important;
      border-bottom: 1px solid #1e293b !important;
    }
    html[data-theme="dark"] .memo-text-tool {
      color: #cbd5e1 !important;
    }
    html[data-theme="dark"] .memo-text-tool:hover {
      background: #1e293b !important;
      color: #60a5fa !important;
    }
    html[data-theme="dark"] .memo-text-separator {
      background: #28354f !important;
    }
    html[data-theme="dark"] .memo-text-editor textarea.form-control {
      background: #0b0f19 !important;
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .memo-text-helper {
      background: #141b2d !important;
      border-top: 1px solid #1e293b !important;
      color: #64748b !important;
    }
    html[data-theme="dark"] .markdown-preview {
      background: #0b0f19 !important;
      border: 1.5px solid #28354f !important;
      border-radius: 10px !important;
      color: #e2e8f0 !important;
    }
    html[data-theme="dark"] .markdown-preview h1,
    html[data-theme="dark"] .markdown-preview h2,
    html[data-theme="dark"] .markdown-preview h3 {
      color: #f8fafc !important;
      border-bottom-color: #28354f !important;
    }
    html[data-theme="dark"] .markdown-preview code {
      background: #1e293b !important;
      color: #f472b6 !important;
    }
    html[data-theme="dark"] .markdown-preview pre {
      background: #050810 !important;
      border: 1px solid #1e293b !important;
      color: #f8fafc !important;
    }

    /* 深色模式：每日备忘录详情弹窗 (DailyDetailModal) */
    html[data-theme="dark"] .daily-quick-add-box {
      background-color: #141b2d !important;
      border: 1.5px dashed #28354f !important;
    }
    html[data-theme="dark"] .daily-quick-add-title {
      color: #cbd5e1 !important;
    }
    html[data-theme="dark"] .daily-quick-memo-input {
      background: #0b0f19 !important;
      border: 1.5px solid #28354f !important;
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .daily-quick-memo-input:focus {
      border-color: #3b82f6 !important;
      box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.22) !important;
    }
    html[data-theme="dark"] #dailyDetailModal .task-item {
      background: #141b2d !important;
      border: 1px solid #28354f !important;
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .data-stats-card {
      background-color: #141b2d !important;
      border: 1px solid #28354f !important;
      color: #cbd5e1 !important;
    }
    html[data-theme="dark"] .stat-completed {
      color: #34d399 !important;
    }
    html[data-theme="dark"] .stat-pending {
      color: #94a3b8 !important;
    }

    /* 深色模式：提醒中心弹窗 (ReminderModal) */
    html[data-theme="dark"] .reminder-content {
      background: #0f172a !important;
      border: 1px solid #1e293b !important;
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .reminder-body {
      background: #0f172a !important;
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .reminder-section-title {
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .reminder-section-title small {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .reminder-item {
      background-color: #141b2d !important;
      border: 1px solid #28354f !important;
      border-left: 4px solid #f59e0b !important;
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .reminder-item:hover {
      background-color: #1a233a !important;
    }
    html[data-theme="dark"] .reminder-item-title {
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .reminder-item-details {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .reminder-actions {
      background: #090d16 !important;
      border-top: 1px solid #1e293b !important;
    }
    html[data-theme="dark"] .reminder-settings {
      color: #cbd5e1 !important;
    }

    /* 深色模式：标记完成按钮组件 (重点修复白底暗字异常) */
    html[data-theme="dark"] .memo-title-completed {
      background: #141b2d !important;
      border: 1.5px solid #28354f !important;
      color: #94a3b8 !important;
      border-radius: 8px !important;
      font-weight: 600 !important;
      padding: 8px 14px !important;
      transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1) !important;
    }
    html[data-theme="dark"] .memo-title-completed:hover {
      background: #1e293b !important;
      border-color: #3b82f6 !important;
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .memo-title-completed.is-completed,
    html[data-theme="dark"] .memo-title-completed:has(input:checked) {
      background: rgba(16, 185, 129, 0.22) !important;
      border-color: #10b981 !important;
      color: #34d399 !important;
      box-shadow: 0 0 14px rgba(16, 185, 129, 0.25) !important;
    }
    html[data-theme="dark"] .memo-title-completed input {
      accent-color: #10b981 !important;
    }

    /* 深色模式：全量按钮组件深度美化 */
    html[data-theme="dark"] .btn {
      border-radius: 8px !important;
      font-weight: 700 !important;
      transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1) !important;
    }
    html[data-theme="dark"] .btn-primary {
      background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%) !important;
      color: #ffffff !important;
      border: none !important;
      box-shadow: 0 3px 12px rgba(37, 99, 235, 0.35) !important;
    }
    html[data-theme="dark"] .btn-primary:hover {
      background: linear-gradient(135deg, #60a5fa 0%, #3b82f6 100%) !important;
      transform: translateY(-1px) !important;
      box-shadow: 0 5px 18px rgba(37, 99, 235, 0.5) !important;
    }
    html[data-theme="dark"] .btn-secondary {
      background: #1e293b !important;
      border: 1px solid #334155 !important;
      color: #cbd5e1 !important;
    }
    html[data-theme="dark"] .btn-secondary:hover {
      background: #334155 !important;
      border-color: #475569 !important;
      color: #ffffff !important;
      transform: translateY(-1px) !important;
    }
    html[data-theme="dark"] .btn-success {
      background: linear-gradient(135deg, #10b981 0%, #059669 100%) !important;
      color: #ffffff !important;
      border: none !important;
      box-shadow: 0 3px 12px rgba(16, 185, 129, 0.35) !important;
    }
    html[data-theme="dark"] .btn-success:hover {
      background: linear-gradient(135deg, #34d399 0%, #10b981 100%) !important;
      transform: translateY(-1px) !important;
      box-shadow: 0 5px 18px rgba(16, 185, 129, 0.5) !important;
    }
    html[data-theme="dark"] .btn-danger {
      background: rgba(239, 68, 68, 0.2) !important;
      border: 1px solid rgba(239, 68, 68, 0.45) !important;
      color: #fca5a5 !important;
      box-shadow: 0 3px 10px rgba(239, 68, 68, 0.2) !important;
    }
    html[data-theme="dark"] .btn-danger:hover {
      background: #ef4444 !important;
      color: #ffffff !important;
      border-color: #ef4444 !important;
      transform: translateY(-1px) !important;
      box-shadow: 0 5px 18px rgba(239, 68, 68, 0.4) !important;
    }
    html[data-theme="dark"] .btn-warning {
      background: rgba(245, 158, 11, 0.2) !important;
      border: 1px solid rgba(245, 158, 11, 0.45) !important;
      color: #fcd34d !important;
      box-shadow: 0 3px 10px rgba(245, 158, 11, 0.2) !important;
    }
    html[data-theme="dark"] .btn-warning:hover {
      background: #f59e0b !important;
      color: #ffffff !important;
      border-color: #f59e0b !important;
      transform: translateY(-1px) !important;
      box-shadow: 0 5px 18px rgba(245, 158, 11, 0.4) !important;
    }
    html[data-theme="dark"] .toolbar-btn-secondary {
      background: #1e293b !important;
      border: 1px solid #334155 !important;
      color: #cbd5e1 !important;
    }
    html[data-theme="dark"] .toolbar-btn-secondary:hover {
      background: #334155 !important;
      color: #ffffff !important;
    }
    html[data-theme="dark"] .toolbar-btn-primary {
      background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%) !important;
      color: #ffffff !important;
      box-shadow: 0 3px 12px rgba(37, 99, 235, 0.35) !important;
      border: none !important;
    }
    html[data-theme="dark"] .toolbar-btn-primary:hover {
      background: linear-gradient(135deg, #60a5fa 0%, #3b82f6 100%) !important;
      transform: translateY(-1px) !important;
      box-shadow: 0 5px 18px rgba(37, 99, 235, 0.5) !important;
    }
    html[data-theme="dark"] .toolbar-btn-success {
      background: linear-gradient(135deg, #10b981 0%, #059669 100%) !important;
      color: #ffffff !important;
      box-shadow: 0 3px 12px rgba(16, 185, 129, 0.35) !important;
      border: none !important;
    }
    html[data-theme="dark"] .toolbar-btn-success:hover {
      background: linear-gradient(135deg, #34d399 0%, #10b981 100%) !important;
      transform: translateY(-1px) !important;
      box-shadow: 0 5px 18px rgba(16, 185, 129, 0.5) !important;
    }
    html[data-theme="dark"] .floating-btn {
      background: #141d33 !important;
      color: #f8fafc !important;
      border: 1.5px solid rgba(255, 255, 255, 0.15) !important;
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.65), 0 0 15px rgba(59, 130, 246, 0.25) !important;
    }
    html[data-theme="dark"] .floating-btn:hover {
      background: #1e2b48 !important;
      border-color: #3b82f6 !important;
      color: #60a5fa !important;
      transform: translateY(-3px) scale(1.06) !important;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.8), 0 0 20px rgba(59, 130, 246, 0.4) !important;
    }
    html[data-theme="dark"] .complete-all-btn {
      background: linear-gradient(135deg, #10b981, #059669) !important;
      color: #ffffff !important;
      box-shadow: 0 4px 12px rgba(16, 185, 129, 0.35) !important;
    }
    html[data-theme="dark"] .complete-all-btn:hover {
      background: linear-gradient(135deg, #34d399, #10b981) !important;
      box-shadow: 0 6px 16px rgba(16, 185, 129, 0.5) !important;
    }
    html[data-theme="dark"] .task-btn {
      border-radius: 6px !important;
      font-weight: 600 !important;
      padding: 5px 10px !important;
      border: 1px solid transparent !important;
      transition: all 0.2s ease !important;
    }
    html[data-theme="dark"] .task-btn-complete {
      background: rgba(16, 185, 129, 0.2) !important;
      color: #34d399 !important;
      border-color: rgba(16, 185, 129, 0.35) !important;
    }
    html[data-theme="dark"] .task-btn-complete:hover {
      background: #10b981 !important;
      color: #ffffff !important;
    }
    html[data-theme="dark"] .task-btn-edit {
      background: rgba(59, 130, 246, 0.2) !important;
      color: #60a5fa !important;
      border-color: rgba(59, 130, 246, 0.35) !important;
    }
    html[data-theme="dark"] .task-btn-edit:hover {
      background: #3b82f6 !important;
      color: #ffffff !important;
    }
    html[data-theme="dark"] .task-btn-delete {
      background: rgba(239, 68, 68, 0.2) !important;
      color: #f87171 !important;
      border-color: rgba(239, 68, 68, 0.35) !important;
    }
    html[data-theme="dark"] .task-btn-delete:hover {
      background: #ef4444 !important;
      color: #ffffff !important;
    }
    html[data-theme="dark"] .user-save-btn {
      background: rgba(16, 185, 129, 0.2) !important;
      color: #34d399 !important;
      border-color: rgba(16, 185, 129, 0.35) !important;
    }
    html[data-theme="dark"] .user-save-btn:hover {
      background: #10b981 !important;
      color: #ffffff !important;
    }
    html[data-theme="dark"] .user-delete-btn:disabled {
      background: #1e293b !important;
      color: #475569 !important;
      border: 1px solid #334155 !important;
      opacity: 0.5 !important;
      cursor: not-allowed !important;
    }
    html[data-theme="dark"] .task-item {
      background: #141d33 !important;
      border: 1px solid rgba(255, 255, 255, 0.08) !important;
      border-left-width: 4px !important;
      border-left-style: solid !important;
      border-radius: 12px !important;
      padding: 14px 16px !important;
      margin-bottom: 12px !important;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35) !important;
      color: #f8fafc !important;
      transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1) !important;
    }
    html[data-theme="dark"] .task-item:hover {
      background: #1a2744 !important;
      border-color: rgba(255, 255, 255, 0.16) !important;
      transform: translateY(-1px) !important;
      box-shadow: 0 8px 22px rgba(0, 0, 0, 0.5) !important;
    }
    html[data-theme="dark"] .task-title {
      color: #f8fafc !important;
      font-weight: 700 !important;
      font-size: 0.96rem !important;
    }
    html[data-theme="dark"] .task-due {
      color: #94a3b8 !important;
      font-size: 0.82rem !important;
    }
    html[data-theme="dark"] .task-content {
      color: #cbd5e1 !important;
      font-size: 0.88rem !important;
      line-height: 1.55 !important;
    }
    html[data-theme="dark"] .reminder-header {
      background: #0f172a !important;
      border-bottom: 1px solid #1e293b !important;
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .close-reminder {
      background: #1e293b !important;
      color: #94a3b8 !important;
      border: 1px solid #334155 !important;
      border-radius: 50% !important;
      width: 32px !important;
      height: 32px !important;
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
    }
    html[data-theme="dark"] .close-reminder:hover {
      background: #334155 !important;
      color: #ffffff !important;
    }
    html[data-theme="dark"] .color-option.selected {
      border: 2px solid #ffffff !important;
      box-shadow: 0 0 0 2px #0f172a, 0 0 10px rgba(255, 255, 255, 0.4) !important;
      transform: scale(1.15) !important;
    }
    html[data-theme="dark"] .clear-search {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .clear-search:hover {
      background-color: rgba(255, 255, 255, 0.1) !important;
      color: #f87171 !important;
    }
    html[data-theme="dark"] .server-session-actions button:last-child {
      background: #1e293b !important;
      border: 1px solid #334155 !important;
      color: #cbd5e1 !important;
    }
    html[data-theme="dark"] .server-session-actions button:last-child:hover {
      background: #334155 !important;
      color: #ffffff !important;
    }

    /* 深色模式：登录界面（纯静态、零光效、零动效） */
    html[data-theme="dark"] #serverLoginOverlay {
      background: #090d16 !important;
    }
    html[data-theme="dark"] .server-login-container {
      background: #0f172a !important;
      border: 1px solid rgba(255, 255, 255, 0.08) !important;
      box-shadow: 0 15px 40px rgba(0, 0, 0, 0.5) !important;
    }
    html[data-theme="dark"] .server-login-brand {
      background: #0f172a !important;
      border-right: 1px solid rgba(255, 255, 255, 0.06) !important;
    }
    html[data-theme="dark"] .server-login-form-area {
      background: #0f172a !important;
    }
    html[data-theme="dark"] .server-auth-header-text h2 {
      color: #f8fafc !important;
    }
    html[data-theme="dark"] .server-auth-header-text p {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .server-auth-tabs {
      background: #141b2d !important;
      border: 1px solid #28354f !important;
    }
    html[data-theme="dark"] .server-auth-tabs button {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .server-auth-tabs button.active {
      background: #2563eb !important;
      color: #ffffff !important;
      box-shadow: 0 2px 8px rgba(37, 99, 235, 0.35) !important;
    }
    html[data-theme="dark"] .server-form-field label {
      color: #cbd5e1 !important;
    }
    html[data-theme="dark"] .server-input-box,
    html[data-theme="dark"] .server-select-box {
      background: #141b2d !important;
      border: 1.5px solid #28354f !important;
      border-radius: 10px !important;
    }
    html[data-theme="dark"] .server-input-box:focus-within,
    html[data-theme="dark"] .server-select-box:focus-within {
      background: #0f172a !important;
      border-color: #3b82f6 !important;
      box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.22) !important;
    }
    html[data-theme="dark"] .server-input-box input,
    html[data-theme="dark"] .server-select-box select {
      background: transparent !important;
      border: 0 !important;
      color: #f8fafc !important;
      outline: none !important;
      box-shadow: none !important;
    }
    html[data-theme="dark"] .server-input-box input:-webkit-autofill,
    html[data-theme="dark"] .server-input-box input:-webkit-autofill:hover,
    html[data-theme="dark"] .server-input-box input:-webkit-autofill:focus,
    html[data-theme="dark"] .server-input-box input:-webkit-autofill:active {
      -webkit-text-fill-color: #f8fafc !important;
      -webkit-box-shadow: 0 0 0 1000px #141b2d inset !important;
      box-shadow: 0 0 0 1000px #141b2d inset !important;
      transition: background-color 5000s ease-in-out 0s !important;
    }
    html[data-theme="dark"] .server-input-icon {
      color: #94a3b8 !important;
      opacity: 0.8 !important;
    }
    html[data-theme="dark"] .server-eye-btn {
      color: #94a3b8 !important;
      opacity: 0.8 !important;
    }
    html[data-theme="dark"] #serverLoginButton,
    html[data-theme="dark"] #serverRegisterButton,
    html[data-theme="dark"] #serverChangePasswordButton {
      background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%) !important;
      box-shadow: 0 4px 15px rgba(37, 99, 235, 0.35) !important;
      color: #ffffff !important;
    }
    html[data-theme="dark"] #serverForgotPwd {
      color: #60a5fa !important;
    }
    html[data-theme="dark"] .server-remember-row {
      color: #94a3b8 !important;
    }
    html[data-theme="dark"] .server-form-footer {
      border-top-color: #1e293b !important;
      color: #64748b !important;
    }

    @media (max-width: 900px) {
      header.app-topbar {
        flex-wrap: wrap;
        padding: 10px 14px;
        gap: 10px;
      }
      .topbar-left {
        order: 1;
      }
      .topbar-right {
        order: 2;
        margin-left: auto;
      }
      .topbar-nav {
        order: 3;
        width: 100%;
        justify-content: space-between;
      }
      .topbar-nav .current-period {
        flex: 1;
        text-align: center;
      }
      .toolbar.workspace-subbar {
        padding: 10px 12px;
        gap: 10px;
      }
      .search-container {
        width: 100%;
        order: 1;
      }
      .month-count-selector {
        order: 2;
      }
      .toolbar-buttons {
        order: 3;
        width: 100%;
        display: grid;
        grid-template-columns: repeat(2, 1fr);
        gap: 8px;
      }
      .toolbar-btn {
        width: 100%;
        justify-content: center;
      }
    }

    @media (max-width: 840px) {
      #serverLoginOverlay {
        padding: 12px;
        align-items: center;
        overflow-x: hidden;
      }
      .server-login-container {
        grid-template-columns: 1fr;
        max-width: 440px;
        border-radius: 20px;
        box-shadow: 0 15px 35px -5px rgba(0, 0, 0, 0.35);
      }
      .server-login-brand {
        padding: 16px 20px;
        flex-direction: row;
        align-items: center;
        justify-content: space-between;
      }
      .server-brand-hero, .server-brand-preview-card, .server-brand-footer {
        display: none !important;
      }
      .server-brand-logo-row {
        gap: 10px;
      }
      .server-brand-logo-icon {
        width: 36px;
        height: 36px;
        font-size: 18px;
        border-radius: 10px;
      }
      .server-brand-app-name {
        font-size: 0.95rem;
      }
      .server-brand-dept {
        display: none;
      }
      .server-login-form-area {
        padding: 24px 20px;
      }
      .server-form-header {
        display: none;
      }
      .server-auth-header-text {
        margin-bottom: 16px;
      }
      .server-auth-header-text h2 {
        font-size: 1.3rem;
      }
      .server-auth-tabs button {
        padding: 9px 2px;
        font-size: 0.8rem;
      }
      .server-input-box input, .server-select-box select {
        font-size: 16px; /* 关键：防止 iOS Safari 聚焦输入框时强制自动放大页面 */
        padding: 10px 10px;
      }
      #serverLoginButton, #serverRegisterButton, #serverChangePasswordButton {
        padding: 12px 16px;
        font-size: 0.9rem;
      }
    }

    @media (max-width: 768px) {
      #serverLoginOverlay {
        overflow-x: hidden;
      }
      /* 手机端日历格：触控放大、日期突出、彩点代替重叠文本 */
      .calendar-day {
        min-height: 56px !important;
        padding: 4px 2px !important;
        border-radius: 8px !important;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: flex-start;
        cursor: pointer;
        -webkit-tap-highlight-color: transparent;
        transition: transform 0.1s ease, background-color 0.1s ease;
      }
      .calendar-day:active {
        background-color: #e2e8f0 !important;
        transform: scale(0.96);
      }
      .calendar-day.today {
        background: rgba(67, 97, 238, 0.08) !important;
        border: 2px solid var(--primary-color) !important;
      }
      .calendar-day.today .day-number {
        background: transparent !important;
        color: var(--primary-color) !important;
        border-radius: 0 !important;
        width: auto !important;
        height: auto !important;
        display: inline-flex !important;
        align-items: center;
        justify-content: center;
        font-weight: 800;
        box-shadow: none !important;
      }
      .calendar-day .day-number {
        font-size: 0.88rem;
        margin-bottom: 2px;
        align-self: center;
        display: flex !important;
        justify-content: center !important;
        align-items: center !important;
        width: 100% !important;
        min-height: auto !important;
      }
      .calendar-day .day-number-text {
        white-space: nowrap !important;
        word-break: keep-all !important;
        text-align: center !important;
        font-weight: 700 !important;
        font-size: 0.88rem !important;
        min-width: 0 !important;
        padding: 0 !important;
        line-height: 1.2 !important;
        flex-shrink: 0 !important;
      }
      .calendar-day .day-number-actions {
        display: none !important;
      }
      .calendar-day .day-add {
        display: none !important;
      }
      .calendar-day .memo-count {
        display: none !important;
      }
      .calendar-day .day-memos {
        display: flex;
        flex-wrap: wrap;
        justify-content: center;
        align-items: center;
        gap: 3px;
        max-height: 22px;
        overflow: hidden;
        width: 100%;
        padding: 1px;
      }
      .calendar-day .day-memo-item {
        padding: 0 !important;
        background: transparent !important;
        border: none !important;
        box-shadow: none !important;
        font-size: 0 !important;
        color: transparent !important;
        line-height: 0 !important;
        margin: 0 !important;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        pointer-events: none; /* 让点触事件直接穿透至单元格触发详情 */
      }
      .calendar-day .day-memo-item .memo-color-dot {
        width: 6px;
        height: 6px;
        border-radius: 999px;
        margin: 0;
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
        flex-shrink: 0;
      }

      /* 每日备忘录弹窗在手机端的友好卡片排版 */
      .task-item {
        padding: 12px 14px;
        border-radius: 12px;
        margin-bottom: 10px;
        background: white;
        border: 1px solid #e2e8f0;
        border-left: 5px solid var(--primary-color);
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.03);
      }
      .task-actions {
        display: flex;
        gap: 8px;
        margin-top: 10px;
        flex-wrap: wrap;
      }
      .task-btn {
        padding: 8px 14px;
        font-size: 0.86rem;
        font-weight: 600;
        border-radius: 8px;
        min-height: 38px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
      }

      /* 移动端输入框防放大（强制 16px） */
      .search-input,
      .month-count-selector select,
      .topbar-member-selector select,
      #quickMemoTitle {
        font-size: 16px !important;
      }
    }

    @media (max-width: 600px) {
      .app-brand .app-title {
        font-size: 1.05rem;
      }
      .topbar-user-badge {
        font-size: 0.72rem;
        padding: 2px 8px;
        max-width: 140px;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .topbar-logout-btn .logout-text {
        display: none;
      }
      .topbar-logout-btn {
        padding: 6px 10px;
      }
      .topbar-member-selector label {
        display: none;
      }
      .topbar-member-selector select {
        max-width: 110px;
        font-size: 12px;
      }
      .toolbar-buttons {
        grid-template-columns: 1fr;
      }
      .floating-actions {
        bottom: 18px;
        right: 18px;
        gap: 10px;
      }
      .floating-btn {
        width: 48px;
        height: 48px;
        font-size: 1.15rem;
      }
    }

    /* 全局弹窗质感动效与毛玻璃遮罩 */
    .modal, .reminder-modal {
      backdrop-filter: blur(8px) !important;
      -webkit-backdrop-filter: blur(8px) !important;
      transition: opacity 0.2s cubic-bezier(0.4, 0, 0.2, 1), visibility 0.2s cubic-bezier(0.4, 0, 0.2, 1) !important;
    }
    .modal.active .modal-content,
    .reminder-modal.active .reminder-content {
      animation: modalFadeIn 0.22s cubic-bezier(0.34, 1.56, 0.64, 1) !important;
    }
    @keyframes modalFadeIn {
      from {
        opacity: 0;
        transform: scale(0.96) translateY(8px);
      }
      to {
        opacity: 1;
        transform: scale(1) translateY(0);
      }
    }

    /* 人员编辑网格自适应 */
    .user-edit-grid {
      display: grid !important;
      grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)) !important;
      gap: 12px !important;
      margin-top: 14px !important;
    }
    @media (max-width: 768px) {
      .user-edit-grid {
        grid-template-columns: 1fr !important;
        gap: 10px !important;
      }
    }
  `;
  document.head.appendChild(style);
}

function injectUserBar() {
  bindAvatarProfileUi();
  const memberSelect = $('serverMemberSelect');
  if (memberSelect && !memberSelect.dataset.bound) {
    memberSelect.dataset.bound = 'true';
    memberSelect.addEventListener('change', (event) => {
      state.selectedUserId = event.target.value;
      renderCustomMemberOptions();
      refreshMemoViews();
    });
  }
  const logoutBtn = $('serverLogout');
  if (logoutBtn && !logoutBtn.dataset.bound) {
    logoutBtn.dataset.bound = 'true';
    logoutBtn.addEventListener('click', logout);
  }
}

function applyRoleScopedUi() {
  const visible = canManageWorkspace();
  ['toolbarPublish', 'toolbarDashboard', 'toolbarImport', 'navDataManagement', 'floatingFunctions', 'viewRecentTasks'].forEach((id) => setElementVisible(id, visible));
  setElementVisible('navSettings', Boolean(state.user));
  const navSettingsLabel = document.querySelector('#navSettings .nav-label');
  if (navSettingsLabel) navSettingsLabel.textContent = visible ? '系统设置' : '个人设置';
  const navSettingsBtn = $('navSettings');
  if (navSettingsBtn) navSettingsBtn.title = visible ? '系统设置' : '个人设置';
  document.querySelectorAll('.admin-only-tab').forEach((tab) => {
    tab.hidden = state.user?.role !== 'admin';
    tab.style.display = state.user?.role === 'admin' ? '' : 'none';
  });
  document.querySelectorAll('#functionsModal .admin-only-nav').forEach((el) => {
    el.hidden = !visible;
    el.style.display = visible ? '' : 'none';
  });
  const fnModal = $('functionsModal');
  if (fnModal) fnModal.dataset.singleTab = String(!visible);
  setElementVisible('toolbarExport', state.user?.role === 'admin');
  setElementVisible('toolbarMore', visible);

  const toolbarButtons = document.querySelector('.toolbar-buttons');
  let staffExport = $('toolbarStaffExport');
  if (!visible && toolbarButtons && !staffExport) {
    staffExport = document.createElement('button');
    staffExport.id = 'toolbarStaffExport';
    staffExport.type = 'button';
    staffExport.className = 'toolbar-btn toolbar-btn-secondary btn btn-outline-secondary';
    staffExport.innerHTML = '<span class="tabler-icon" data-icon="file-spreadsheet" aria-hidden="true"></span><span>导出月报</span>';
    staffExport.title = '导出我的工作日历记录 (Excel)';
    staffExport.addEventListener('click', exportStaffCalendarExcel);
    toolbarButtons.append(staffExport);
    addTablerIcon(staffExport, 'file-spreadsheet');
  }
  if (staffExport) setElementVisible('toolbarStaffExport', !visible);

  $('toolbarNewMemo')?.classList.toggle('toolbar-btn-full', false);
  if (!visible) state.activeView = 'calendar';
  applyMainView();
  if (toolbarButtons) toolbarButtons.style.display = '';
  if (!visible && fnModal?.classList.contains('active') && fnModal.dataset.section !== 'reminderSettings') {
    closeFunctionsModal();
  }
}

function applyMainView() {
  if (editorLastView !== state.activeView) {
    editorNavigationVersion += 1;
    editorLastView = state.activeView;
  }
  const dashboardVisible = canManageWorkspace() && state.activeView === 'dashboard';
  const weeklyPlanVisible = state.activeView === 'weeklyPlan';
  const calendarVisible = !dashboardVisible && !weeklyPlanVisible;

  setElementVisible('dashboardPage', dashboardVisible);
  setElementVisible('weeklyPlanPage', weeklyPlanVisible);

  const calendarContainer = document.querySelector('.calendar-container');
  if (calendarContainer) {
    calendarContainer.hidden = !calendarVisible;
    calendarContainer.style.display = calendarVisible ? '' : 'none';
  }
  setElementVisible('teamLeaderboard', canManageWorkspace() && calendarVisible);

  // 同步侧边栏菜单激活态
  $('navCalendar')?.classList.toggle('active', calendarVisible);
  $('navWeeklyPlan')?.classList.toggle('active', weeklyPlanVisible);
  $('toolbarDashboard')?.classList.toggle('active', dashboardVisible);

  // 同步顶部面包屑导航路径
  const breadcrumb = $('headerBreadcrumb');
  if (breadcrumb) {
    if (weeklyPlanVisible) {
      breadcrumb.innerHTML = '<i class="fas fa-tasks text-primary"></i> <span>周计划与周报</span>';
    } else if (dashboardVisible) {
      breadcrumb.innerHTML = '<i class="fas fa-chart-line text-primary"></i> <span>研发数据大屏</span>';
    } else {
      breadcrumb.innerHTML = '<i class="fas fa-calendar-alt text-primary"></i> <span>工作日历</span>';
    }
  }

  // 成员与月数都是月历筛选项；其他页面使用各自的视图切换。
  setElementVisible('memberSelectWrap', canManageWorkspace() && calendarVisible);
  setElementVisible('monthCountSelectorWrap', calendarVisible);

  // 顶部搜索框场景自适应：仅在日历视图显示，大屏与周计划保持顶部通栏清爽
  const searchWrap = document.querySelector('.header-search');
  if (searchWrap) {
    searchWrap.style.display = calendarVisible ? '' : 'none';
  }

  if (dashboardVisible) renderDashboard();
  if (weeklyPlanVisible) renderWeeklyPlanPage();

  // 跨视图平滑淡入转场 (Cross-fade Transition)
  const currentActiveEl = dashboardVisible ? $('dashboardPage') : (weeklyPlanVisible ? $('weeklyPlanPage') : calendarContainer);
  if (currentActiveEl && state.lastActiveView !== state.activeView) {
    currentActiveEl.classList.remove('view-enter-active');
    void currentActiveEl.offsetWidth; // 触发回流重绘
    currentActiveEl.classList.add('view-enter-active');
    state.lastActiveView = state.activeView;
  }
}

function openWeeklyPlanPage(refDate, viewMode) {
  state.activeView = 'weeklyPlan';
  // Navigation opens this week; an explicit date still opens its requested week.
  state.weeklyPlanDate = refDate ? new Date(refDate) : new Date();
  state.weeklyPlanView = viewMode || (canManageWorkspace() ? 'team' : 'personal');
  state.weeklyMobileDay = null;
  closeFunctionsModal();
  applyMainView();
  try {
    window.location.hash = 'weekly-plan';
  } catch (e) {}
  window.requestAnimationFrame(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

function closeWeeklyPlanPage() {
  state.activeView = 'calendar';
  if (window.location.hash === '#weekly-plan') {
    try {
      history.pushState("", document.title, window.location.pathname + window.location.search);
    } catch (e) {}
  }
  renderTeamLeaderboard();
  applyMainView();
  window.requestAnimationFrame(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

function openDashboardPage() {
  if (!canManageWorkspace()) return;
  state.activeView = 'dashboard';
  closeFunctionsModal();
  applyMainView();
  window.requestAnimationFrame(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

function closeDashboardPage() {
  state.activeView = 'calendar';
  renderTeamLeaderboard();
  applyMainView();
  window.requestAnimationFrame(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

function resolveEffectiveTheme(preference = state.themePreference) {
  if (preference === 'dark' || preference === 'light') return preference;
  return (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
}

function themeToggleIconClass(pref, mode) {
  if (pref === 'light') return 'fas fa-sun';
  if (pref === 'dark') return 'fas fa-moon';
  return 'fas fa-desktop';
}

function themeToggleLabelText(pref) {
  if (pref === 'light') return '浅色模式';
  if (pref === 'dark') return '深色模式';
  return '跟随系统';
}

let activeThemeTransition = null;
let themeTransitionVersion = 0;
let themeFallbackTimer = null;

function applyTheme(preference, originEl) {
  const version = ++themeTransitionVersion;
  activeThemeTransition?.skipTransition();
  activeThemeTransition = null;
  window.clearTimeout(themeFallbackTimer);
  const root = document.documentElement;
  root.classList.remove('to-dark', 'to-light', 'theme-transitioning');
  const pref = (preference === 'system' || preference === 'dark' || preference === 'light')
    ? preference
    : (localStorage.getItem('appThemePreference') || 'system');
  state.themePreference = pref;
  localStorage.setItem('appThemePreference', pref);

  const effectiveTheme = resolveEffectiveTheme(pref);
  state.themeMode = effectiveTheme;
  localStorage.setItem('appThemeMode', effectiveTheme);

  const isDark = effectiveTheme === 'dark';
  const iconClass = themeToggleIconClass(pref, effectiveTheme);
  const labelText = themeToggleLabelText(pref);
  let titleText = `当前：跟随系统 [${isDark ? '深色' : '浅色'}] (点击切换为浅色)`;
  if (pref === 'light') titleText = '当前：浅色模式 (点击切换为深色)';
  else if (pref === 'dark') titleText = '当前：深色模式 (点击切换为跟随系统)';

  // 实际更新 DOM 属性
  function commitTheme() {
    if (version !== themeTransitionVersion) return;
    const root = document.documentElement;
    root.setAttribute('data-theme', effectiveTheme);
    root.setAttribute('data-bs-theme', effectiveTheme);
    root.setAttribute('data-theme-preference', pref);
    root.classList.toggle('dark', isDark);
    root.classList.toggle('light', !isDark);
    root.style.colorScheme = effectiveTheme;
    if (document.body) document.body.style.colorScheme = effectiveTheme;
    const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
    if (colorSchemeMeta) colorSchemeMeta.content = effectiveTheme;
    const metaThemeColor = document.querySelector('meta[name="theme-color"]');
    if (metaThemeColor) metaThemeColor.content = isDark ? '#182433' : '#ffffff';

    const topbarBtn = $('themeToggleBtn');
    if (topbarBtn) {
      topbarBtn.innerHTML = `<i class="${iconClass}"></i><span class="nav-label">${labelText}</span>`;
      topbarBtn.title = titleText;
      topbarBtn.blur();
    }
    const loginBtn = $('loginThemeToggle');
    if (loginBtn) {
      loginBtn.innerHTML = `<i class="${iconClass}"></i> <span class="login-theme-label">${labelText}</span>`;
      loginBtn.title = titleText;
    }
  }

  // 未改变实际颜色和减弱动画模式直接更新按钮状态。
  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (prefersReduced || root.dataset.theme === effectiveTheme) {
    commitTheme();
    return;
  }
  if (!document.startViewTransition) {
    root.classList.add('theme-transitioning');
    void root.offsetWidth;
    commitTheme();
    themeFallbackTimer = window.setTimeout(() => {
      if (version === themeTransitionVersion) root.classList.remove('theme-transitioning');
    }, 350);
    return;
  }

  // 计算动画起点（从触发按钮中心 or 页面中心）
  let x = window.innerWidth / 2;
  let y = window.innerHeight / 2;
  const btn = originEl || $('themeToggleBtn');
  if (btn) {
    const rect = btn.getBoundingClientRect();
    x = Math.round(rect.left + rect.width / 2);
    y = Math.round(rect.top + rect.height / 2);
  }
  // 圆形半径需覆盖页面最远角
  const maxRadius = Math.ceil(Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y)
  ));

  root.style.setProperty('--theme-x', `${x}px`);
  root.style.setProperty('--theme-y', `${y}px`);
  root.style.setProperty('--theme-r', `${maxRadius}px`);

  // 标记切换方向，供 CSS ::view-transition 选择器区分扩散/收缩
  root.classList.remove('to-dark', 'to-light');
  root.classList.add(isDark ? 'to-dark' : 'to-light');

  try {
    const transition = document.startViewTransition(commitTheme);
    activeThemeTransition = transition;
    // Skipping an animation also rejects ready; consume it to avoid an unhandled rejection.
    transition.ready?.catch(() => {});
    transition.updateCallbackDone?.catch(() => {});
    transition.finished.catch(() => {}).finally(() => {
      if (version !== themeTransitionVersion) return;
      root.classList.remove('to-dark', 'to-light');
      if (activeThemeTransition === transition) activeThemeTransition = null;
    });
  } catch (error) {
    root.classList.remove('to-dark', 'to-light');
    commitTheme();
  }
}



function toggleTheme(originEl) {
  let nextPref = 'dark';
  if (state.themePreference === 'dark') {
    nextPref = 'system';
  } else if (state.themePreference === 'system') {
    nextPref = 'light';
  } else {
    nextPref = 'dark';
  }
  applyTheme(nextPref, originEl);
}

function resetMemoSnapshot() {
  state.memoRequestVersion += 1;
  state.reminderRequestVersion += 1;
  state.memoDetailRequestVersion += 1;
  state.memoRequestController?.abort();
  state.weeklyRequestVersion += 1;
  state.weeklyRequestController?.abort();
  state.weeklyRequestController = null;
  state.weeklyMemos = [];
  state.weeklySummaries = [];
  state.weeklyDataRangeKey = '';
  state.weeklyDataLoadingKey = '';
  state.weeklyDataErrorKey = '';
  state.weeklyDataError = '';
  state.weeklySummaryDrafts = {};
  state.memoRequestController = null;
  state.selectedMemoId = null;
  state.memos = [];
  state.memoMonthCache?.clear();
  state.reminders = [];
  state.reminderError = '';
  state.reminderEtag = '';
  state.weeklyMemosEtag = '';
  state.weeklySummariesEtag = '';
  state.notificationEtag = '';
  state.notificationIdsKey = '';
  state.notificationEtagToken = '';
  state.memoEtag = '';
  state.memoRangeKey = '';
  state.dashboardRiskFilter = 'risk';
  state.dashboardTaskFilter = 'all';
  state.dashboardTaskOwnerId = null;
  state.dashboardTaskDate = '';
  state.dashboardTaskQuery = '';
  state.dashboardTaskLimit = 25;
  state.dashboardReturnScrollY = null;
  if ($('dashboardTaskModal')?.classList.contains('active')) {
    hideDialog('memoModal');
    closeDashboardTaskList();
  }
  $('dashboardTaskList')?.replaceChildren();
}

function beginSession(user) {
  closeEditorDraftsForSession();
  clearAvatarSession();
  state.sessionVersion += 1;
  state.initialLoadSessionVersion = null;
  stopRealtimeRefresh();
  stopDueReminderTimer();
  resetMemoSnapshot();
  state.user = user;
  renderCurrentUserAvatar();
  state.users = [];
  state.opsStatus = null;
  return state.sessionVersion;
}

function isCurrentSession(sessionVersion) {
  return Boolean(state.token && state.user && sessionVersion === state.sessionVersion);
}

function setAuthBusy(busy, message = '') {
  if (busy && $('serverLoginHistory')) $('serverLoginHistory').open = false;
  document.querySelectorAll('#serverLoginOverlay input, #serverLoginOverlay select, #serverLoginOverlay button').forEach((element) => {
    element.disabled = busy;
  });
  if ($('serverLoginError')) $('serverLoginError').textContent = message;
}

function showAppLoadFailure(error) {
  hideLoginOverlay();
  showSessionOverlay(`日历加载失败：${error.message}`, { error: true });
}

async function retryAppStart() {
  if (!state.token || !state.user) return;
  hideLoginOverlay();
  resetSessionProgress();
  showSessionOverlay('正在重新加载日历…', { percent: 12 });
  const sessionVersion = beginSession(state.user);
  try {
    await startApp(sessionVersion);
  } catch (error) {
    if (isCurrentSession(sessionVersion)) showAppLoadFailure(error);
  }
}

async function login() {
  const username = $('serverLoginUser').value.trim();
  const password = $('serverLoginPass').value;
  let sessionVersion = null;
  setAuthBusy(true, '正在验证账号…');

  try {
    const data = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password })
    });
    state.token = data.token;
    localStorage.setItem('calendarToken', state.token);
    updateSavedLogin(username, password);
    rememberLoginAccount(username);
    hideLoginOverlay();
    resetSessionProgress();
    showSessionOverlay('正在加载日历…', { percent: 15 });
    sessionVersion = beginSession(data.user);
    await startApp(sessionVersion);
  } catch (error) {
    if (sessionVersion && isCurrentSession(sessionVersion)) showAppLoadFailure(error);
    else {
      hideSessionOverlay();
      showLoginOverlay(error.message);
      setAuthBusy(false, error.message);
    }
  }
}

async function registerAccount() {
  const displayName = $('serverRegisterName').value.trim();
  const username = displayName;
  const password = $('serverRegisterPass').value;
  const jobTitle = $('serverRegisterRole').value;
  let sessionVersion = null;
  setAuthBusy(true, '正在注册账号…');

  try {
    const data = await request('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password, displayName, jobTitle })
    });
    state.token = data.token;
    localStorage.setItem('calendarToken', state.token);
    updateSavedLogin(username, password, true);
    rememberLoginAccount(username);
    hideLoginOverlay();
    resetSessionProgress();
    showSessionOverlay('正在加载日历…', { percent: 15 });
    sessionVersion = beginSession(data.user);
    await startApp(sessionVersion);
  } catch (error) {
    if (sessionVersion && isCurrentSession(sessionVersion)) showAppLoadFailure(error);
    else {
      hideSessionOverlay();
      showLoginOverlay(error.message);
      activateAuthPanel('register');
      setAuthBusy(false, error.message);
    }
  }
}

async function changePasswordFromLogin() {
  const username = $('serverPasswordUser').value.trim();
  const oldPassword = $('serverOldPassword').value;
  const newPassword = $('serverNewPassword').value;
  const confirmPassword = $('serverConfirmPassword').value;

  if (!username || !oldPassword || !newPassword || !confirmPassword) {
    $('serverLoginError').textContent = '请完整填写用户名、原密码和新密码';
    return;
  }

  if (newPassword !== confirmPassword) {
    $('serverLoginError').textContent = '两次输入的新密码不一致';
    return;
  }

  try {
    await request('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ username, oldPassword, newPassword })
    });
    const savedLogin = readSavedLogin();
    const hasSavedPassword = readSavedLoginAccounts().some((account) => account.username === username);
    if (hasSavedPassword) {
      const accounts = readSavedLoginAccounts().map((account) => account.username === username ? {username, password: newPassword} : account);
      localStorage.setItem(savedLoginAccountsKey, JSON.stringify(accounts));
      if (savedLogin.username === username) localStorage.setItem(savedLoginKey, JSON.stringify({username, password: newPassword}));
    }
    if ($('serverRememberLogin')) $('serverRememberLogin').checked = hasSavedPassword;
    $('serverLoginUser').value = username;
    $('serverLoginPass').value = hasSavedPassword ? newPassword : '';
    $('serverOldPassword').value = '';
    $('serverNewPassword').value = '';
    $('serverConfirmPassword').value = '';
    activateAuthPanel('login');
    $('serverLoginError').textContent = '密码已修改，请使用新密码登录';
  } catch (error) {
    activateAuthPanel('password');
    $('serverLoginError').textContent = error.message;
  }
}

async function restoreSession() {
  applyTheme(state.themePreference);
  if (!state.token) {
    showLoginOverlay();
    return;
  }

  let sessionVersion = null;
  resetSessionProgress();
  showSessionOverlay('正在恢复登录状态…', { percent: 10 });
  try {
    const data = await request('/auth/me');
    sessionVersion = beginSession(data.user);
    updateSessionProgress(25, '正在验证身份信息…');
    await startApp(sessionVersion);
  } catch (error) {
    if (sessionVersion && isCurrentSession(sessionVersion)) {
      showAppLoadFailure(error);
      return;
    }
    localStorage.removeItem('calendarToken');
    state.token = '';
    state.user = null;
    resetMemoSnapshot();
    hideSessionOverlay();
    showLoginOverlay('登录状态已失效，请重新登录');
    setAuthBusy(false, '登录状态已失效，请重新登录');
  }
}

function showWorkspaceFromTop() {
  if (window.innerWidth > 768) return;
  const toTop = () => window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
  toTop();
  window.requestAnimationFrame(toTop);
}

function resetSessionViewState() {
  state.currentDate = new Date();
  state.selectedUserId = canManageWorkspace() ? 'all' : String(state.user?.id || '');
  state.calendarStatusFilter = 'all';
  state.activeView = 'calendar';
  state.weeklyPlanView = canManageWorkspace() ? 'team' : 'personal';
  state.selectedAgendaDate = dateKey(new Date());
  state.opsStatus = null;
  const searchInput = $('searchInput');
  if (searchInput) {
    searchInput.value = '';
    searchInput.setAttribute('readonly', '');
  }
  if ($('clearSearch')) $('clearSearch').style.display = 'none';
  if ($('searchMatchBadge')) $('searchMatchBadge').hidden = true;
}

async function startApp(sessionVersion = state.sessionVersion) {
  if (!isCurrentSession(sessionVersion)) return false;
  updateSessionProgress(32, '正在初始化工作区环境…');
  injectUserBar();
  resetSessionViewState();
  $('serverUserName').textContent = state.user.displayName;
  $('serverUserRole').textContent = displayUserRoleDept(state.user);
  renderCurrentUserAvatar();
  applyRoleScopedUi();
  updateSessionProgress(50, '正在同步团队人员列表…');
  await loadUsers(sessionVersion);
  if (!isCurrentSession(sessionVersion)) return false;
  updateSessionProgress(72, '正在拉取工作日历事项…');
  const initialSnapshotLoaded = await loadMemos({ force: true, sessionVersion });
  if (!isCurrentSession(sessionVersion)) return false;
  if (!initialSnapshotLoaded || state.memoRangeKey !== currentMemoRangeKey()) {
    throw new Error('首次日历数据未完成加载');
  }
  updateSessionProgress(90, '正在校验待办与提醒…');
  await loadReminders(sessionVersion);
  startDueReminderTimer();
  dispatchPendingDueReminders();
  updateSessionProgress(94, '正在准备界面样式…');
  await waitForWorkspaceStyles();
  if (!isCurrentSession(sessionVersion)) return false;
  state.initialLoadSessionVersion = sessionVersion;
  startRealtimeRefresh();
  updateSessionProgress(100, '加载完成，正在呈现工作台…');
  await new Promise(r => setTimeout(r, 260));
  hideLoginOverlay();
  hideSessionOverlay();
  showWorkspaceFromTop();
  return true;
}

function logout() {
  closeEditorDraftsForSession();
  clearAvatarSession();
  state.sessionVersion += 1;
  stopRealtimeRefresh();
  stopDueReminderTimer();
  resetMemoSnapshot();
  state.token = '';
  state.user = null;
  state.users = [];
  state.opsStatus = null;
  localStorage.removeItem('calendarToken');
  hideSessionOverlay();
  resetSessionProgress();
  showLoginOverlay();
  setAuthBusy(false);
}

async function loadUsers(sessionVersion = state.sessionVersion) {
  if (!canManageWorkspace()) {
    if (!isCurrentSession(sessionVersion)) return false;
    state.users = state.user ? [state.user] : [];
    state.selectedUserId = String(state.user?.id || '');
    renderMemberSelect();
    return true;
  }

  const data = await request('/users');
  if (!isCurrentSession(sessionVersion)) return false;
  state.users = data.users;
  if (state.selectedUserId !== 'all' && !state.users.some((user) => String(user.id) === String(state.selectedUserId))) {
    state.selectedUserId = 'all';
  }
  renderMemberSelect();
  return true;
}

function renderMemberSelect() {
  const select = $('serverMemberSelect');
  const options = [];
  if (canManageWorkspace()) options.push('<option value="all">全部成员</option>');
  options.push(...state.users.map((user) => `<option value="${user.id}">${escapeHtml(user.displayName)}（${escapeHtml(displayUserRole(user))}）</option>`));
  select.innerHTML = options.join('');
  select.value = state.selectedUserId;
  renderCustomMemberOptions();
}

function taskAssigneeCandidates() {
  return state.users.filter((user) => Number(user.id) !== Number(state.user?.id));
}

function normalizeTaskAssignees(candidates = taskAssigneeCandidates()) {
  const validIds = candidates.map((user) => Number(user.id));
  const validSet = new Set(validIds);
  state.taskAssigneeIds = state.taskAssigneeIds.map(Number).filter((id) => validSet.has(id));

  if (!state.taskAssigneeIds.length && validIds.length) {
    state.taskAssigneeIds = [validIds[0]];
  }

  if (state.taskAssigneeMode === 'single' && state.taskAssigneeIds.length > 1) {
    state.taskAssigneeIds = [state.taskAssigneeIds[0]];
  }
}

function selectAllTaskAssignees() {
  state.taskAssigneeMode = 'multi';
  const candidates = taskAssigneeCandidates();
  state.taskAssigneeIds = candidates.map((u) => Number(u.id));
  renderTaskAssignees();
}

function clearTaskAssignees() {
  state.taskAssigneeIds = [];
  renderTaskAssignees();
}

function renderTaskAssignees() {
  const box = $('taskAssigneeTags');
  if (!box) return;
  const candidates = taskAssigneeCandidates();
  normalizeTaskAssignees(candidates);
  const selectedSet = new Set(state.taskAssigneeIds.map(Number));
  document.querySelectorAll('.task-assignee-mode').forEach((button) => {
    button.classList.toggle('active', button.dataset.mode === state.taskAssigneeMode);
  });
  const summary = $('taskAssigneeSummary');
  if (summary) summary.textContent = candidates.length ? `已选择 ${state.taskAssigneeIds.length} / ${candidates.length} 人` : '暂无可分配人员';
  box.innerHTML = candidates.length
    ? candidates.map((user) => {
      const selected = selectedSet.has(Number(user.id));
      return `
        <button class="assignee-tag ${selected ? 'selected' : ''}" type="button" data-user-id="${user.id}">
          <span class="assignee-tag-name">${escapeHtml(user.displayName)}</span>
          <span class="assignee-tag-role">${escapeHtml(displayUserRole(user))}</span>
        </button>
      `;
    }).join('')
    : '<div class="assignee-empty">暂无可分配人员</div>';
}

function setTaskAssigneeMode(mode) {
  state.taskAssigneeMode = mode === 'single' ? 'single' : 'multi';
  normalizeTaskAssignees();
  renderTaskAssignees();
}

function toggleTaskAssignee(userId) {
  const id = Number(userId);
  if (!id) return;
  if (state.taskAssigneeMode === 'single') {
    state.taskAssigneeIds = [id];
    renderTaskAssignees();
    return;
  }
  const selectedSet = new Set(state.taskAssigneeIds.map(Number));
  if (selectedSet.has(id)) selectedSet.delete(id);
  else selectedSet.add(id);
  state.taskAssigneeIds = Array.from(selectedSet);
  renderTaskAssignees();
}

function selectedTaskAssigneeIds() {
  normalizeTaskAssignees();
  return state.taskAssigneeIds.map(Number).filter(Boolean);
}

function visibleMonths() {
  return Array.from({ length: state.monthsToShow }, (_, index) => {
    const date = new Date(state.currentDate);
    date.setDate(1);
    date.setMonth(date.getMonth() + index);
    return date;
  });
}

function currentMemoRange() {
  const firstMonth = visibleMonths()[0] || new Date();
  return { startMonth: monthKey(firstMonth), months: state.monthsToShow };
}

function currentMemoRangeKey() {
  const { startMonth, months } = currentMemoRange();
  return `${startMonth}:${months}`;
}

function currentMemoCacheKey(rangeKey = currentMemoRangeKey()) {
  const userId = canManageWorkspace() ? 'all' : String(state.user?.id || '');
  return `${rangeKey}:${userId}`;
}

function isMonthInRange(targetMonth, startMonth, monthsCount) {
  if (!targetMonth || !startMonth) return false;
  const [startY, startM] = startMonth.split('-').map(Number);
  const [targetY, targetM] = targetMonth.split('-').map(Number);
  const diff = (targetY - startY) * 12 + (targetM - startM);
  return diff >= 0 && diff < monthsCount;
}

let prefetchAdjacentTimer = null;
function schedulePrefetchAdjacentMonths({ immediate = false, force = false } = {}) {
  if (prefetchAdjacentTimer) clearTimeout(prefetchAdjacentTimer);
  if (immediate) {
    prefetchAdjacentTimer = null;
    void prefetchAdjacentMonths({ force });
    return;
  }
  prefetchAdjacentTimer = setTimeout(() => {
    prefetchAdjacentTimer = null;
    void prefetchAdjacentMonths({ force });
  }, 120);
}

async function prefetchAdjacentMonths({ force = false } = {}) {
  if (!state.token || document.hidden || state.activeView !== 'calendar') return;
  const sessionVersion = state.sessionVersion;
  const monthsList = visibleMonths();
  const firstMonth = monthsList[0] || new Date(state.currentDate);
  const lastMonth = monthsList[monthsList.length - 1] || firstMonth;
  const prevMonthDate = new Date(firstMonth.getFullYear(), firstMonth.getMonth() - 1, 1);
  const nextMonthDate = new Date(lastMonth.getFullYear(), lastMonth.getMonth() + 1, 1);
  const userId = canManageWorkspace() ? 'all' : String(state.user?.id || '');
  const adjacentSingleMonths = [monthKey(prevMonthDate), monthKey(nextMonthDate)];
  let updatedPadding = false;

  await Promise.all(adjacentSingleMonths.map(async (startMonth) => {
    const cacheKey = `${startMonth}:1:${userId}`;
    const existing = state.memoMonthCache?.get(cacheKey);
    if (!force && existing && (Date.now() - (existing.loadedAt || 0) < 15000)) return;
    const headers = (!force && existing?.etag) ? { 'If-None-Match': existing.etag } : {};
    try {
      const query = new URLSearchParams({ startMonth, months: '1', userId });
      const data = await request(`/memos?${query.toString()}`, { headers });
      if (!isCurrentSession(sessionVersion)) return;
      if (data?.notModified) {
        if (existing) existing.loadedAt = Date.now();
        return;
      }
      if (Array.isArray(data?.memos)) {
        const sorted = sortMemosForCalendar(data.memos);
        state.memoMonthCache.set(cacheKey, {
          memos: sorted,
          etag: data.etag || '',
          loadedAt: Date.now()
        });
        updatedPadding = true;
      }
    } catch (_) {}
  }));

  if (updatedPadding && isCurrentSession(sessionVersion) && state.activeView === 'calendar') {
    renderMultiMonthCalendar();
    renderMobileAgenda();
  }
}

function memoQueryParams() {
  const { startMonth, months } = currentMemoRange();
  return new URLSearchParams({
    startMonth,
    months: String(months),
    userId: canManageWorkspace() ? 'all' : String(state.user?.id || '')
  });
}

async function loadMemos({ force = false, sessionVersion = state.sessionVersion } = {}) {
  if (!isCurrentSession(sessionVersion)) return false;

  const rangeKey = currentMemoRangeKey();
  const cacheKey = currentMemoCacheKey(rangeKey);
  const requestVersion = ++state.memoRequestVersion;
  state.memoRequestController?.abort();
  const controller = new AbortController();
  state.memoRequestController = controller;

  // 1. 内存缓存秒开：若已有该月缓存数据，0ms 立即渲染呈现全部当月日志
  const cached = state.memoMonthCache?.get(cacheKey);
  let renderedFromCache = false;
  if (cached && !force) {
    state.memos = cached.memos;
    state.memoEtag = cached.etag || '';
    state.memoRangeKey = rangeKey;
    refreshMemoViews();
    renderedFromCache = true;
    // 15 秒内且非强制刷新，直接复用并触发预加载
    if (Date.now() - (cached.loadedAt || 0) < 15000) {
      schedulePrefetchAdjacentMonths({ immediate: true });
      return true;
    }
  }

  const headers = (!force && (cached?.etag || (state.memoRangeKey === rangeKey && state.memoEtag)))
    ? { 'If-None-Match': cached?.etag || state.memoEtag }
    : {};

  try {
    const data = await request(`/memos?${memoQueryParams().toString()}`, {
      headers,
      signal: controller.signal
    });
    if (!isCurrentSession(sessionVersion) || requestVersion !== state.memoRequestVersion) return false;

    if (data.notModified) {
      if (cached) cached.loadedAt = Date.now();
      schedulePrefetchAdjacentMonths({ immediate: true, force });
      return true;
    }

    if (!Array.isArray(data.memos)) throw new Error('日历数据格式无效');
    const sorted = sortMemosForCalendar(data.memos);
    state.memos = sorted;
    state.memoEtag = data.etag || '';
    state.memoRangeKey = rangeKey;
    if (state.memoMonthCache) {
      state.memoMonthCache.set(cacheKey, {
        memos: sorted,
        etag: data.etag || '',
        loadedAt: Date.now()
      });
      if (state.monthsToShow > 1) {
        const userId = canManageWorkspace() ? 'all' : String(state.user?.id || '');
        for (const mDate of visibleMonths()) {
          const mKey = monthKey(mDate);
          state.memoMonthCache.set(`${mKey}:1:${userId}`, {
            memos: sorted.filter((m) => String(m.date || '').startsWith(mKey)),
            etag: '',
            loadedAt: Date.now()
          });
        }
      }
    }
    refreshMemoViews();
    schedulePrefetchAdjacentMonths({ immediate: true, force });
    return true;
  } catch (error) {
    if (error.name === 'AbortError') return false;
    if (renderedFromCache) return true;
    throw error;
  } finally {
    if (state.memoRequestController === controller) state.memoRequestController = null;
  }
}

async function loadReminders(sessionVersion = state.sessionVersion, { force = false } = {}) {
  if (!isCurrentSession(sessionVersion)) return false;
  const requestVersion = ++state.reminderRequestVersion;
  const headers = !force && state.reminderEtag && !state.reminderError
    ? { 'If-None-Match': state.reminderEtag }
    : {};
  let changed = false;
  try {
    const data = await request('/memos/reminders', { headers });
    if (!isCurrentSession(sessionVersion) || requestVersion !== state.reminderRequestVersion) return false;
    if (data.notModified) {
      state.reminderError = '';
      return true;
    }
    if (!Array.isArray(data.memos)) throw new Error('提醒数据格式无效');
    state.reminders = data.memos;
    state.reminderEtag = data.etag || '';
    state.reminderError = '';
    changed = true;
  } catch (error) {
    if (!isCurrentSession(sessionVersion) || requestVersion !== state.reminderRequestVersion) return false;
    state.reminderError = error.message || '提醒读取失败';
  }
  updateReminderBadge();
  if ($('reminderModal')?.classList.contains('active')) renderReminderList();
  if (changed && state.user?.role !== 'admin') checkEngineerNotifications();
  return !state.reminderError;
}

function refreshMemoViews() {
  renderMultiMonthCalendar();
  renderMobileAgenda();
  renderTeamLeaderboard();
  applyMainView();
  updateStats();
  updateReminderBadge();
  if (state.activeView === 'weeklyPlan') renderWeeklyPlanPage();
  if ($('reminderModal')?.classList.contains('active')) showReminderModal();
  if ($('dailyDetailModal')?.classList.contains('active')) loadDailyDetailMemos(state.dailyDetailDate);
}

function memoInVisibleMonths(memo) {
  const memoMonth = String(memo?.date || '').slice(0, 7);
  if (!memoMonth) return false;
  return visibleMonths().some((date) => monthKey(date) === memoMonth);
}

function sortMemosForCalendar(memos) {
  return [...memos].sort((a, b) => (
    String(a.date || '').localeCompare(String(b.date || ''))
    || String(a.ownerName || '').localeCompare(String(b.ownerName || ''), 'zh-CN')
    || Number(a.id || 0) - Number(b.id || 0)
  ));
}

function upsertMemos(list, memos, shouldInclude) {
  const byId = new Map(list.map((memo) => [String(memo.id), memo]));
  for (const memo of memos) {
    if (!memo?.id) continue;
    const id = String(memo.id);
    if (shouldInclude(memo)) byId.set(id, memo);
    else byId.delete(id);
  }
  return sortMemosForCalendar(Array.from(byId.values()));
}

function summarizeMemo(memo) {
  const { content, ...summary } = memo || {};
  const source = String(content ?? summary.contentPreview ?? '');
  return {
    ...summary,
    ...(content !== undefined ? { content } : {}),
    contentPreview: String(summary.contentPreview ?? source.slice(0, 320)),
    contentLength: Number(summary.contentLength ?? source.length)
  };
}

function syncMemosLocally(memos) {
  const updates = (Array.isArray(memos) ? memos : [memos])
    .filter((memo) => memo?.id)
    .map(summarizeMemo);
  if (!updates.length) return false;

  state.memos = upsertMemos(state.memos, updates, memoInVisibleMonths);

  // 同步更新跨月份缓存池，保证所有已加载月份数据保持最新
  if (state.memoMonthCache) {
    const userId = canManageWorkspace() ? 'all' : String(state.user?.id || '');
    for (const [key, cacheEntry] of state.memoMonthCache.entries()) {
      cacheEntry.memos = upsertMemos(cacheEntry.memos, updates, (memo) => {
        const [startMonth, monthsStr] = key.split(':');
        const months = Number(monthsStr) || 1;
        const memoMonth = String(memo?.date || '').slice(0, 7);
        return isMonthInRange(memoMonth, startMonth, months);
      });
      cacheEntry.etag = '';
    }
    const missingAdjacentMonths = new Set();
    for (const memo of updates) {
      const mMonth = String(memo?.date || '').slice(0, 7);
      if (mMonth && !memoInVisibleMonths(memo) && !state.memoMonthCache.has(`${mMonth}:1:${userId}`)) {
        missingAdjacentMonths.add(mMonth);
      }
    }
    if (missingAdjacentMonths.size) {
      schedulePrefetchAdjacentMonths({ immediate: true, force: true });
    }
  }

  // 若事项已完成或成果已确认，即时消除该事项在顶部的未读通知
  const completedIds = new Set(updates.filter(m => m.completed || m.deliveryStatus === 'confirmed').map(m => String(m.id)));
  if (completedIds.size && Array.isArray(state.engineerNotifications) && state.engineerNotifications.length) {
    const nextNotifs = state.engineerNotifications.filter(n => n.memoId == null || !completedIds.has(String(n.memoId)));
    if (nextNotifs.length !== state.engineerNotifications.length) {
      state.engineerNotifications = nextNotifs;
      state.notificationEtag = '';
      state.notificationIdsKey = '';
      if (state.engineerNotifications.length) {
        showEngineerUrgeBanner(state.engineerNotifications);
      } else {
        dismissEngineerUrgeBanner();
      }
    }
  }

  if (state.weeklyDataRangeKey) {
    const { monday, nextSunday } = getWeekRange(state.weeklyPlanDate);
    const start = dateKey(monday);
    const end = dateKey(nextSunday);
    state.weeklyMemos = upsertMemos(state.weeklyMemos, updates,
      (memo) => memo.date >= start && memo.date <= end);
  }
  state.memoEtag = '';
  state.weeklyMemosEtag = '';
  state.reminderEtag = '';
  refreshMemoViews();
  return true;
}

function removeMemosLocally(memoIds) {
  const ids = new Set((Array.isArray(memoIds) ? memoIds : [memoIds]).map(String));
  if (!ids.size) return;
  if (Array.isArray(state.engineerNotifications) && state.engineerNotifications.length) {
    const nextNotifications = state.engineerNotifications.filter(
      (n) => n.memoId != null && !ids.has(String(n.memoId))
    );
    if (nextNotifications.length !== state.engineerNotifications.length) {
      state.engineerNotifications = nextNotifications;
      state.notificationEtag = '';
      state.notificationIdsKey = '';
      if (state.engineerNotifications.length) {
        showEngineerUrgeBanner(state.engineerNotifications);
      } else {
        dismissEngineerUrgeBanner();
      }
    }
  }

  // 同步在跨月份缓存池中移除对应事项
  if (state.memoMonthCache) {
    for (const cacheEntry of state.memoMonthCache.values()) {
      cacheEntry.memos = cacheEntry.memos.filter((memo) => !ids.has(String(memo.id)));
      cacheEntry.etag = '';
    }
  }

  state.memos = state.memos.filter((memo) => !ids.has(String(memo.id))).map((memo) => {
    let changed = false;
    let next = { ...memo };
    if (memo.rolloverToId && ids.has(String(memo.rolloverToId))) {
      next.rolloverToId = null;
      changed = true;
    }
    if (memo.rolloverFromId && ids.has(String(memo.rolloverFromId))) {
      next.rolloverFromId = null;
      changed = true;
    }
    return changed ? next : memo;
  });
  state.weeklyMemos = state.weeklyMemos.filter((memo) => !ids.has(String(memo.id))).map((memo) => {
    let changed = false;
    let next = { ...memo };
    if (memo.rolloverToId && ids.has(String(memo.rolloverToId))) {
      next.rolloverToId = null;
      changed = true;
    }
    if (memo.rolloverFromId && ids.has(String(memo.rolloverFromId))) {
      next.rolloverFromId = null;
      changed = true;
    }
    return changed ? next : memo;
  });
  state.memoEtag = '';
  state.weeklyMemosEtag = '';
  state.reminderEtag = '';
  refreshMemoViews();
  void loadReminders();
}

async function syncMemoMutationOrReload(payload) {
  if (!syncMemosLocally(payload?.memo || payload?.memos || [])) {
    await loadMemos({ force: true });
  }
  await loadReminders();
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, limit), items.length);

  async function consume() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await worker(items[index], index);
    }
  }

  await Promise.all(Array.from({ length: workerCount }, consume));
  return results;
}

function canRealtimeRefresh() {
  return Boolean(
    state.token
    && state.initialLoadSessionVersion === state.sessionVersion
    && !document.hidden
    && !$('memoModal')?.classList.contains('active')
    && !$('functionsModal')?.classList.contains('active')
    && !(state.activeView === 'weeklyPlan'
      && document.activeElement?.closest('.wp-summary-panel, .wp-day-quick-add'))
  );
}

async function refreshMemosInBackground() {
  if (!canRealtimeRefresh() || state.realtimeRefreshBusy) return;
  state.realtimeRefreshBusy = true;
  try {
    await loadMemos();
    if (state.activeView === 'weeklyPlan') await loadWeeklyPlanData({ force: true, silent: true });
    await loadReminders();
  } catch (error) {
    console.warn('实时刷新失败', error);
  } finally {
    state.realtimeRefreshBusy = false;
  }
}

function startRealtimeRefresh() {
  stopRealtimeRefresh();
  state.realtimeRefreshTimer = window.setInterval(refreshMemosInBackground, 15000);
}

async function shiftVisibleMonth(delta) {
  state.calendarStatusFilter = 'all';
  const current = state.currentDate;
  state.currentDate = new Date(current.getFullYear(), current.getMonth() + delta, 1);
  const periodDisplay = $('currentPeriod');
  if (periodDisplay) {
    const months = visibleMonths();
    const startMonth = months[0];
    const endMonth = months[months.length - 1];
    periodDisplay.textContent = state.monthsToShow === 1
      ? `${startMonth.getFullYear()}年${startMonth.getMonth() + 1}月`
      : `${startMonth.getFullYear()}年${startMonth.getMonth() + 1}月 - ${endMonth.getFullYear()}年${endMonth.getMonth() + 1}月`;
  }

  // 立即乐观刷新视图，消除月份标题与卡片脱节的视觉延迟
  const targetRangeKey = currentMemoRangeKey();
  const cached = state.memoMonthCache ? state.memoMonthCache.get(currentMemoCacheKey(targetRangeKey)) : null;
  if (cached && Array.isArray(cached.memos)) {
    // 缓存命中：0ms 瞬间显示当月全部日志与日历
    state.memos = cached.memos;
    state.memoEtag = cached.etag || '';
    state.memoRangeKey = targetRangeKey;
    refreshMemoViews();
  } else {
    // 缓存未命中：先渲染目标月份的日历卡片骨架与日期网格，避免画面停留在上一月份
    state.memos = [];
    state.memoRangeKey = targetRangeKey;
    refreshMemoViews();
  }

  await loadMemos();
}

function stopRealtimeRefresh() {
  if (state.realtimeRefreshTimer) window.clearInterval(state.realtimeRefreshTimer);
  state.realtimeRefreshTimer = null;
  state.realtimeRefreshBusy = false;
}

function findKnownMemoById(memoId) {
  if (memoId == null || memoId === '') return null;
  const target = String(memoId);
  const direct = state.memos?.find((m) => String(m.id) === target);
  if (direct) return direct;
  const weekly = state.weeklyMemos?.find((m) => String(m.id) === target);
  if (weekly) return weekly;
  if (state.memoMonthCache) {
    for (const entry of state.memoMonthCache.values()) {
      const hit = entry?.memos?.find((m) => String(m.id) === target);
      if (hit) return hit;
    }
  }
  return state.reminders?.find((m) => String(m.id) === target) || null;
}

function patchKnownMemoFields(memoId, patch) {
  if (memoId == null || !patch) return;
  const target = String(memoId);
  const applyTo = (list) => {
    if (!Array.isArray(list)) return;
    const hit = list.find((m) => String(m.id) === target);
    if (hit) Object.assign(hit, patch);
  };
  applyTo(state.memos);
  applyTo(state.weeklyMemos);
  applyTo(state.reminders);
  if (state.memoMonthCache) {
    for (const entry of state.memoMonthCache.values()) {
      applyTo(entry?.memos);
    }
  }
}

function getGridCandidateMemos() {
  const byId = new Map();
  const userId = canManageWorkspace() ? 'all' : String(state.user?.id || '');
  if (state.memoMonthCache) {
    const suffix = `:${userId}`;
    for (const [key, entry] of state.memoMonthCache.entries()) {
      if (!key.endsWith(suffix) || !Array.isArray(entry?.memos)) continue;
      for (const memo of entry.memos) {
        if (memo?.id != null) byId.set(String(memo.id), memo);
      }
    }
  }
  if (Array.isArray(state.weeklyMemos)) {
    for (const memo of state.weeklyMemos) {
      if (memo?.id == null) continue;
      if (userId !== 'all' && String(memo.ownerId) !== userId) continue;
      byId.set(String(memo.id), memo);
    }
  }
  if (Array.isArray(state.memos)) {
    for (const memo of state.memos) {
      if (memo?.id != null) byId.set(String(memo.id), memo);
    }
  }
  return sortMemosForCalendar(Array.from(byId.values()));
}

function filterMemosByToolbar(sourceMemos) {
  const searchTerm = ($('searchInput')?.value || '').trim().toLowerCase();
  return sourceMemos.filter((memo) => {
    if (state.selectedUserId !== 'all' && String(memo.ownerId) !== String(state.selectedUserId)) return false;
    if (!searchTerm) return true;
    return [memo.title, memo.contentPreview, memo.ownerName, memo.departmentName]
      .some((value) => String(value || '').toLowerCase().includes(searchTerm));
  });
}

function getVisibleMemos() {
  return filterMemosByToolbar(state.memos);
}

function getVisibleGridMemos() {
  return filterMemosByToolbar(getGridCandidateMemos());
}

function applyCalendarStatusFilter(memos) {
  if (state.calendarStatusFilter === 'completed') return memos.filter((memo) => memo.completed);
  if (state.calendarStatusFilter === 'pending') return memos.filter((memo) => !memo.completed);
  if (state.calendarStatusFilter === 'submitted') {
    return memos.filter((memo) => !memo.completed && memoDeliveryStatus(memo) === 'submitted');
  }
  return memos;
}

function getCalendarMemos() {
  return applyCalendarStatusFilter(getVisibleMemos());
}

function getCalendarGridMemos() {
  return applyCalendarStatusFilter(getVisibleGridMemos());
}

function setCalendarStatusFilter(filter) {
  state.calendarStatusFilter = ['completed', 'pending', 'submitted'].includes(filter) ? filter : 'all';
  renderMultiMonthCalendar();
  renderMobileAgenda();
}

function resetAllCalendarFilters() {
  state.calendarStatusFilter = 'all';
  if (canManageWorkspace() && state.selectedUserId !== 'all') {
    state.selectedUserId = 'all';
    const memberSelect = $('serverMemberSelect');
    if (memberSelect) memberSelect.value = 'all';
    renderCustomMemberOptions();
  }
  const searchInput = $('searchInput');
  if (searchInput && searchInput.value) {
    searchInput.value = '';
    if ($('clearSearch')) $('clearSearch').style.display = 'none';
  }
  renderTeamLeaderboard();
  renderMultiMonthCalendar();
  renderMobileAgenda();
}

function updateSearchMatchBadge() {
  const badge = $('searchMatchBadge');
  const searchTerm = ($('searchInput')?.value || '').trim();
  if (!badge) return;
  if (!searchTerm) {
    badge.hidden = true;
    badge.classList.remove('is-zero');
    return;
  }
  const matchedCount = getCalendarMemos().length;
  badge.hidden = false;
  badge.textContent = matchedCount > 0 ? `匹配 ${matchedCount} 条` : '0 条匹配';
  badge.classList.toggle('is-zero', matchedCount === 0);
}

function latestMemoColor() {
  const allMemos = [
    ...(Array.isArray(state.weeklyMemos) ? state.weeklyMemos : []),
    ...(Array.isArray(state.memos) ? state.memos : [])
  ];
  return allMemos
    .filter((memo) => memo && memo.color)
    .sort((a, b) => {
      const timeDiff = new Date(b.updatedAt || b.createdAt || b.date || 0) - new Date(a.updatedAt || a.createdAt || a.date || 0);
      return timeDiff || Number(b.id || 0) - Number(a.id || 0);
    })[0]?.color || '';
}

function renderMultiMonthCalendar() {
  const container = $('multiMonthCalendar');
  const periodDisplay = $('currentPeriod');
  const months = visibleMonths();
  container.className = `multi-month-calendar ${state.monthsToShow === 1 ? 'grid-1' : 'grid-2'}`;
  document.querySelector('.container')?.classList.toggle('single-month', state.monthsToShow === 1);
  const startMonth = months[0];
  const endMonth = months[months.length - 1];
  periodDisplay.textContent = state.monthsToShow === 1
    ? `${startMonth.getFullYear()}年${startMonth.getMonth() + 1}月`
    : `${startMonth.getFullYear()}年${startMonth.getMonth() + 1}月 - ${endMonth.getFullYear()}年${endMonth.getMonth() + 1}月`;
  container.innerHTML = months.map((monthDate, index) => createMonthCalendar(monthDate, index)).join('');
  updateSearchMatchBadge();
}

function isRoutineDeliverableChoice(val) {
  const s = String(val || '').trim();
  return s === '日常事务（无需交付物）' || s === '日常事务（无需交付审核）' || s.includes('无需交付');
}

function hasMemoActualDeliverable(memo) {
  const val = String(memo?.actualDeliverable || '').trim();
  return Boolean(val && !isRoutineDeliverableChoice(val));
}

function hasMemoExpectedDeliverable() {
  return false;
}

function memoDeliveryStatus(memo) {
  if (!memo) return 'none';
  const raw = String(memo.deliveryStatus || '').trim();
  const hasActual = hasMemoActualDeliverable(memo);
  if (!hasActual && isRoutineDeliverableChoice(memo.actualDeliverable)) {
    return 'none';
  }
  if (memo.completed) {
    return (hasActual || raw === 'confirmed') ? 'confirmed' : 'none';
  }
  if (raw === 'submitted' || raw === 'returned') return raw;
  if (hasActual) return 'submitted';
  return 'none';
}

function renderMemoDeliveryCellPill(memo) {
  const status = memoDeliveryStatus(memo);
  if (status === 'submitted') {
    return `<span class="memo-delivery-pill is-submitted" title="${escapeHtml(memo.actualDeliverable ? `已提交：${memo.actualDeliverable}（等待管理员确认）` : '已提交成果，等待管理员确认')}">📦待确认</span>`;
  }
  if (status === 'returned') {
    return `<span class="memo-delivery-pill is-returned" title="${escapeHtml(memo.reviewComment ? `退回修改：${memo.reviewComment}` : '成果已被退回修改')}">↩退回</span>`;
  }
  if (status === 'confirmed') {
    return `<span class="memo-delivery-pill is-confirmed" title="${escapeHtml(memo.actualDeliverable ? `成果已确认：${memo.actualDeliverable}` : '成果已确认归档')}">✓已确认</span>`;
  }
  return '';
}

function renderMobileAgenda() {
  const agenda = $('mobileAgenda');
  if (!agenda) return;
  const months = visibleMonths();
  const renderedMatchingCell = state.selectedAgendaDate
    && document.querySelector(`.calendar-day[data-date="${state.selectedAgendaDate}"]`);
  if (!renderedMatchingCell && !months.some((month) => monthKey(month) === state.selectedAgendaDate.slice(0, 7))) {
    state.selectedAgendaDate = dateKey(new Date(months[0].getFullYear(), months[0].getMonth(), 1));
  }
  const selected = state.selectedAgendaDate;
  const [year, month, day] = selected.split('-').map(Number);
  const label = `${year}年${month}月${day}日`;
  const items = getCalendarGridMemos().filter((memo) => memo.date === selected);
  agenda.innerHTML = `
    <div class="mobile-agenda-header">
      <div><span class="mobile-agenda-kicker">当天事项</span><strong>${label}</strong><span class="mobile-agenda-count">${items.length} 条</span></div>
      <button class="btn btn-primary" id="mobileAgendaAdd" type="button">新建备忘录</button>
    </div>
    <div class="mobile-agenda-list">
      ${items.length ? items.map((memo) => {
        const dStatus = memoDeliveryStatus(memo);
        const statusCls = memo.completed
          ? 'completed'
          : (dStatus === 'submitted' ? 'submitted' : (dStatus === 'returned' ? 'returned' : 'pending'));
        const statusLabel = memo.completed
          ? (dStatus === 'confirmed' ? '已确认' : '已完成')
          : (dStatus === 'submitted' ? '待确认' : (dStatus === 'returned' ? '退回修改' : (dStatus === 'in_progress' ? '待交成果' : '未完成')));
        const statusIcon = memo.completed
          ? 'fas fa-check-circle'
          : (dStatus === 'submitted' ? 'fas fa-box-open' : (dStatus === 'returned' ? 'fas fa-undo-alt' : 'far fa-circle'));
        return `
        <button class="mobile-agenda-item ${memo.completed ? 'completed' : ''}" data-memo-id="${memo.id}" type="button">
          <span class="mobile-agenda-dot" style="background:${escapeHtml(memo.completed ? '#94a3b8' : (memo.color || colors[0]))}"></span>
          <span class="mobile-agenda-item-text">
            <strong class="${memo.completed ? 'completed' : ''}">${escapeHtml(memo.title || '无标题')}</strong>
            ${memo.ownerName && canManageWorkspace() ? `<small>${escapeHtml(memo.ownerName)}</small>` : ''}
          </span>
          <span class="mobile-agenda-status ${statusCls}" data-id="${memo.id}" title="${escapeHtml(statusLabel)}">
            <i class="${statusIcon}"></i> ${statusLabel}
          </span>
        </button>`;
      }).join('') : `
        <div class="mobile-agenda-empty">
          <div class="empty-icon"><i class="far fa-calendar-check"></i></div>
          <div class="empty-title">当天暂无待办事项</div>
          <div class="empty-sub">点击右上角“新建备忘录”添加日程</div>
        </div>`}
    </div>`;
  document.querySelectorAll('.calendar-day[data-date]').forEach((cell) => {
    cell.classList.toggle('agenda-selected', cell.dataset.date === selected);
  });
}

function leaderboardPeriodText() {
  const months = visibleMonths();
  const startMonth = months[0];
  const endMonth = months[months.length - 1];
  if (!startMonth || !endMonth) return '';
  return state.monthsToShow === 1
    ? `${startMonth.getFullYear()}年${startMonth.getMonth() + 1}月`
    : `${startMonth.getFullYear()}年${startMonth.getMonth() + 1}月 - ${endMonth.getFullYear()}年${endMonth.getMonth() + 1}月`;
}

function leaderboardRows() {
  const byUser = new Map(state.users.map((user) => [Number(user.id), {
    user,
    total: 0,
    completed: 0,
    pending: 0,
    rate: 0
  }]));

  for (const memo of state.memos) {
    const ownerId = Number(memo.ownerId);
    if (!byUser.has(ownerId)) continue;
    const row = byUser.get(ownerId);
    row.total += 1;
    if (memo.completed) row.completed += 1;
    else row.pending += 1;
  }

  return Array.from(byUser.values())
    .filter((row) => row.total > 0)
    .map((row) => ({ ...row, rate: Math.round((row.completed / row.total) * 100) }))
    .sort((a, b) => b.rate - a.rate || b.completed - a.completed || a.pending - b.pending || a.user.displayName.localeCompare(b.user.displayName, 'zh-CN'));
}

function visiblePeriodRange() {
  const months = visibleMonths();
  const first = months[0] || new Date();
  const last = months[months.length - 1] || first;
  return {
    start: new Date(first.getFullYear(), first.getMonth(), 1),
    end: new Date(last.getFullYear(), last.getMonth() + 1, 0, 23, 59, 59, 999)
  };
}

function dashboardMemos() {
  return canManageWorkspace() ? state.memos : [];
}

function memoDateObject(memo) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(memo.date || ''));
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function memoDeadlineDate(memo) {
  if (memo.dueTime) {
    const due = new Date(memo.dueTime);
    if (!Number.isNaN(due.getTime())) return due;
  }
  const date = memoDateObject(memo);
  if (!date) return null;
  date.setHours(23, 59, 59, 999);
  return date;
}

function memoUpdatedDate(memo) {
  const updated = new Date(memo.updatedAt || memo.createdAt || memo.date);
  return Number.isNaN(updated.getTime()) ? memoDateObject(memo) : updated;
}

function isOverdueMemo(memo, now = new Date()) {
  const deadline = memoDeadlineDate(memo);
  return Boolean(deadline && !memo.completed && deadline < now);
}

function isDueSoonMemo(memo, now = new Date()) {
  const deadline = memoDeadlineDate(memo);
  if (!deadline || memo.completed || deadline < now) return false;
  return deadline.getTime() - now.getTime() <= 3 * 24 * 60 * 60 * 1000;
}

function isStaleMemo(memo, now = new Date()) {
  const updated = memoUpdatedDate(memo);
  if (!updated || memo.completed) return false;
  return now.getTime() - updated.getTime() > 7 * 24 * 60 * 60 * 1000;
}

function dashboardUserRows() {
  const now = new Date();
  const byUser = new Map(state.users.map((user) => [Number(user.id), {
    user,
    total: 0,
    completed: 0,
    submitted: 0,
    returned: 0,
    pending: 0,
    overdue: 0,
    dueSoon: 0,
    stale: 0,
    rate: 0
  }]));

  for (const memo of dashboardMemos()) {
    const row = byUser.get(Number(memo.ownerId));
    if (!row) continue;
    row.total += 1;
    const dStatus = memoDeliveryStatus(memo);
    if (memo.completed) row.completed += 1;
    else {
      row.pending += 1;
      if (dStatus === 'submitted') row.submitted += 1;
      else if (dStatus === 'returned') row.returned += 1;
    }
    if (isOverdueMemo(memo, now)) row.overdue += 1;
    else if (isDueSoonMemo(memo, now)) row.dueSoon += 1;
    if (isStaleMemo(memo, now)) row.stale += 1;
  }

  return Array.from(byUser.values())
    .filter((row) => row.total > 0)
    .map((row) => ({ ...row, rate: row.total ? Math.round((row.completed / row.total) * 100) : 0 }))
    .sort((a, b) => b.overdue - a.overdue || b.submitted - a.submitted || b.pending - a.pending || b.dueSoon - a.dueSoon || a.rate - b.rate || a.user.displayName.localeCompare(b.user.displayName, 'zh-CN'));
}

function dashboardSummary() {
  const now = new Date();
  const memos = dashboardMemos();
  const total = memos.length;
  const completed = memos.filter((memo) => memo.completed).length;
  const submitted = memos.filter((memo) => !memo.completed && memoDeliveryStatus(memo) === 'submitted').length;
  const returned = memos.filter((memo) => !memo.completed && memoDeliveryStatus(memo) === 'returned').length;
  const pending = total - completed;
  const overdue = memos.filter((memo) => isOverdueMemo(memo, now)).length;
  const dueSoon = memos.filter((memo) => isDueSoonMemo(memo, now)).length;
  const stale = memos.filter((memo) => isStaleMemo(memo, now)).length;
  const today = dateKey(now);
  const todayTotal = memos.filter((memo) => memo.date === today).length;
  const todayCompleted = memos.filter((memo) => memo.date === today && memo.completed).length;
  return {
    total,
    completed,
    submitted,
    returned,
    pending,
    overdue,
    dueSoon,
    stale,
    todayTotal,
    todayCompleted,
    rate: total ? Math.round((completed / total) * 100) : 0,
    activeUsers: dashboardUserRows().length
  };
}

function renderDashboardMetrics(summary) {
  const metrics = $('dashboardMetrics');
  if (!metrics) return;
  const todayPart = summary.todayTotal > 0
    ? `今日已完成 ${summary.todayCompleted}/${summary.todayTotal}`
    : '今日暂无排期';
  const dueSoonPart = summary.dueSoon > 0 ? ` · ${summary.dueSoon} 项3日内到期` : '';
  const riskTotal = summary.overdue + summary.returned;
  const riskFilter = summary.overdue > 0 ? 'overdue' : (summary.returned > 0 ? 'returned' : 'risk');
  const riskSub = riskTotal > 0
    ? `逾期 ${summary.overdue} 项 · 退回待改 ${summary.returned} 项`
    : '无逾期与退回，运行健康';

  metrics.innerHTML = `
    <button type="button" class="dashboard-metric metric-total" data-dashboard-list-filter="all" aria-label="查看月度总任务：已完成 ${summary.completed}，共 ${summary.total}">
      <div class="dashboard-metric-top">
        <span class="dashboard-metric-label">月度总览与达成率</span>
        <span class="dashboard-metric-icon"><i class="fas fa-chart-pie"></i></span>
      </div>
      <div class="dashboard-metric-value-row">
        <div class="dashboard-metric-value">${summary.completed}<span class="metric-denom">/ ${summary.total}</span></div>
        <span class="metric-rate-pill">${summary.rate}%</span>
      </div>
      <div class="metric-mini-bar" aria-hidden="true"><div class="metric-mini-fill" style="width:${summary.rate}%"></div></div>
      <div class="dashboard-metric-sub">
        <span>${summary.activeUsers} 名成员参与</span><span class="dashboard-metric-open" aria-hidden="true">明细 <i class="fas fa-angle-right"></i></span>
      </div>
    </button>

    <button type="button" class="dashboard-metric metric-${summary.pending ? 'pending' : 'safe'}" data-dashboard-list-filter="pending" aria-label="查看推进中事项：${summary.pending}">
      <div class="dashboard-metric-top">
        <span class="dashboard-metric-label">推进中与今日动态</span>
        <span class="dashboard-metric-icon"><i class="fas fa-hourglass-half"></i></span>
      </div>
      <div class="dashboard-metric-value">${summary.pending}</div>
      <div class="dashboard-metric-sub">
        <span>${escapeHtml(todayPart + dueSoonPart)}</span><span class="dashboard-metric-open" aria-hidden="true">查看 <i class="fas fa-angle-right"></i></span>
      </div>
    </button>

    <button type="button" class="dashboard-metric metric-${summary.submitted ? 'warning' : 'safe'}" data-dashboard-list-filter="submitted" aria-label="查看待验收事项：${summary.submitted}">
      <div class="dashboard-metric-top">
        <span class="dashboard-metric-label">待您验收（成果确认）</span>
        <span class="dashboard-metric-icon"><i class="fas fa-box-open"></i></span>
      </div>
      <div class="dashboard-metric-value">${summary.submitted}</div>
      <div class="dashboard-metric-sub">
        <span>${summary.submitted ? '已交成果，点击逐项批阅' : '待审成果已全部清零'}</span><span class="dashboard-metric-open" aria-hidden="true">批阅 <i class="fas fa-angle-right"></i></span>
      </div>
    </button>

    <button type="button" class="dashboard-metric metric-${riskTotal ? 'danger' : 'safe'}" data-dashboard-list-filter="${riskFilter}" aria-label="查看逾期与退回预警：${riskTotal}">
      <div class="dashboard-metric-top">
        <span class="dashboard-metric-label">逾期与退回预警</span>
        <span class="dashboard-metric-icon"><i class="fas ${riskTotal ? 'fa-exclamation-triangle' : 'fa-shield-alt'}"></i></span>
      </div>
      <div class="dashboard-metric-value">${riskTotal}</div>
      <div class="dashboard-metric-sub">
        <span>${escapeHtml(riskSub)}</span><span class="dashboard-metric-open" aria-hidden="true">跟进 <i class="fas fa-angle-right"></i></span>
      </div>
    </button>
  `;
}

function renderDashboardActiveUserRow(row) {
  const hasOverdue = row.overdue > 0;
  const overdueWidth = hasOverdue && row.total > 0
    ? Math.min(100 - row.rate, Math.max(4, Math.round((row.overdue / row.total) * 100)))
    : 0;
  const initial = (row.user.displayName || '用').trim().charAt(0);
  const inProgressCount = Math.max(0, row.pending - (row.submitted || 0) - (row.returned || 0));
  const pills = [
    `<span class="stat-pill pill-total">总 ${row.total}</span>`,
    `<span class="stat-pill pill-completed">已确认 ${row.completed}</span>`
  ];
  if (row.submitted > 0) pills.push(`<span class="stat-pill pill-submitted is-alert">📦 待确认 ${row.submitted}</span>`);
  if (row.returned > 0) pills.push(`<span class="stat-pill pill-returned is-alert">↩ 退回 ${row.returned}</span>`);
  if (inProgressCount > 0) pills.push(`<span class="stat-pill pill-pending">进行中 ${inProgressCount}</span>`);
  if (row.overdue > 0) pills.push(`<span class="stat-pill pill-overdue is-alert">逾期 ${row.overdue}</span>`);
  if (row.dueSoon > 0) pills.push(`<span class="stat-pill pill-duesoon is-alert">临近 ${row.dueSoon}</span>`);

  return `
    <div class="dashboard-user-row ${hasOverdue ? 'has-overdue' : ''}" data-dashboard-user-id="${row.user.id}" title="点击在右侧抽屉查看或批阅 ${escapeHtml(row.user.displayName)} 的事项" style="--dashboard-rate:${row.rate}%">
      <div class="user-row-profile">
        <div class="user-row-avatar avatar-normal" ${userAvatarAttributes(row.user)}>
          ${escapeHtml(initial)}
        </div>
        <div class="user-row-info">
          <div class="dashboard-user-name">${escapeHtml(row.user.displayName)}</div>
          <div class="dashboard-user-role">
            <span class="user-role-tag">${escapeHtml(displayUserRole(row.user))}</span>
            ${row.user.departmentName ? `<span class="user-dept-tag">${escapeHtml(row.user.departmentName)}</span>` : ''}
          </div>
        </div>
      </div>
      <div class="user-row-center">
        <div class="dashboard-progress">
          <div class="dashboard-progress-fill fill-normal"></div>
          ${overdueWidth > 0 ? `<div class="dashboard-progress-overdue" style="width:${overdueWidth}%"></div>` : ''}
        </div>
        <div class="dashboard-user-stats">
          ${pills.join('')}
        </div>
      </div>
      <div class="user-row-rate">
        <div class="dashboard-user-rate">${row.rate}%</div>
        <div class="user-rate-label">完成率</div>
      </div>
    </div>
  `;
}

function renderDashboardCompletedUserRow(row) {
  const initial = (row.user.displayName || '用').trim().charAt(0);
  return `
    <div class="dashboard-user-row is-complete is-compact" data-dashboard-user-id="${row.user.id}" title="点击在右侧抽屉查看 ${escapeHtml(row.user.displayName)} 的已完成事项">
      <div class="user-row-profile">
        <div class="user-row-avatar avatar-complete" ${userAvatarAttributes(row.user)}>
          ${escapeHtml(initial)}
        </div>
        <div class="user-row-info">
          <div class="dashboard-user-name">${escapeHtml(row.user.displayName)}</div>
          <div class="dashboard-user-role">
            <span class="user-role-tag">${escapeHtml(displayUserRole(row.user))}</span>
          </div>
        </div>
      </div>
      <div class="user-row-compact-meta">
        <span class="compact-done-count">共 ${row.total} 项全达成</span>
        <span class="dashboard-user-rate rate-complete">100%</span>
      </div>
    </div>
  `;
}

function renderDashboardUserLoad(rows) {
  const box = $('dashboardUserLoad');
  if (!box) return;
  if (!rows.length) {
    box.innerHTML = '<div class="dashboard-empty"><i class="fas fa-users" style="font-size:2rem;margin-bottom:8px;opacity:0.4;display:block;"></i>当前月份范围内暂无人员任务数据</div>';
    return;
  }

  const activeRows = rows.filter((row) => row.pending > 0);
  const completedRows = rows.filter((row) => row.pending === 0);
  const parts = [];

  if (activeRows.length) {
    parts.push(`<div class="dashboard-active-list">${activeRows.map(renderDashboardActiveUserRow).join('')}</div>`);
  }

  if (completedRows.length) {
    parts.push(`
      <div class="dashboard-user-group-header ${activeRows.length ? 'has-top-gap' : ''}">
        <span><i class="fas fa-check-circle"></i> 已全部达成（${completedRows.length} 人）</span>
        <small>点击成员可查看详情</small>
      </div>
      <div class="dashboard-completed-grid">
        ${completedRows.map(renderDashboardCompletedUserRow).join('')}
      </div>
    `);
  }

  box.innerHTML = parts.join('');
}

const dashboardTaskFilters = {
  all: '总任务', pending: '未完成', submitted: '待验收', returned: '退回修改',
  overdue: '已逾期', dueSoon: '临近截止', stale: '久未更新', completed: '已确认', today: '今日任务', risk: '全部风险'
};
const dashboardRiskKinds = ['risk', 'overdue', 'submitted', 'returned', 'dueSoon', 'stale'];

function dashboardMemoRisks(memo, now = new Date()) {
  if (memo.completed) return [];
  const kinds = [];
  if (isOverdueMemo(memo, now)) kinds.push('overdue');
  const status = memoDeliveryStatus(memo);
  if (status === 'returned') kinds.push('returned');
  if (status === 'submitted') kinds.push('submitted');
  if (isDueSoonMemo(memo, now)) kinds.push('dueSoon');
  if (isStaleMemo(memo, now)) kinds.push('stale');
  return kinds;
}

function dashboardMatchesFilter(memo, filter, now = new Date()) {
  if (filter === 'all') return true;
  if (filter === 'completed') return Boolean(memo.completed);
  if (filter === 'pending') return !memo.completed;
  if (filter === 'today') return memo.date === dateKey(now);
  const kinds = dashboardMemoRisks(memo, now);
  return filter === 'risk' ? kinds.length > 0 : kinds.includes(filter);
}

function dashboardFilterCounts(memos = dashboardMemos(), now = new Date()) {
  return Object.fromEntries(Object.keys(dashboardTaskFilters).map((filter) => [filter,
    memos.filter((memo) => dashboardMatchesFilter(memo, filter, now)).length]));
}

function dashboardOwnerName(memo) {
  return memo.ownerName || state.users.find((user) => String(user.id) === String(memo.ownerId))?.displayName || '未知人员';
}

function dashboardDeadlineLabel(memo) {
  const deadline = memoDeadlineDate(memo);
  return deadline ? deadline.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '未设置截止时间';
}

function dashboardRelativeTimeInfo(memo, now = new Date()) {
  const deadline = memoDeadlineDate(memo);
  if (!deadline) return { text: memo.date || '未设限期', cls: '' };
  const diffMs = deadline.getTime() - now.getTime();
  if (!memo.completed && diffMs < 0) {
    const absHours = Math.floor(Math.abs(diffMs) / 3600000);
    const days = Math.floor(absHours / 24);
    return {
      text: days >= 1 ? `已逾期 ${days} 天` : `已逾期 ${Math.max(1, absHours)} 小时`,
      cls: 'is-overdue-tag'
    };
  }
  const todayStr = dateKey(now);
  const dueDayStr = dateKey(deadline);
  const hm = deadline.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (dueDayStr === todayStr) {
    return { text: `今日 ${hm === '23:59' ? '截止' : `${hm} 截止`}`, cls: 'is-today-tag' };
  }
  const diffDays = Math.ceil(diffMs / 86400000);
  if (!memo.completed && diffDays >= 1 && diffDays <= 3) {
    return { text: diffDays === 1 ? '明日截止' : `${diffDays} 天后截止`, cls: 'is-soon-tag' };
  }
  return { text: `${deadline.getMonth() + 1}/${deadline.getDate()} ${hm === '23:59' ? '' : hm}`.trim(), cls: '' };
}

function dashboardRiskEntries(filter = 'risk', now = new Date()) {
  return dashboardMemos().filter((memo) => dashboardMatchesFilter(memo, filter, now)).map((memo) => {
    const kinds = dashboardMemoRisks(memo, now);
    const first = kinds[0];
    return { memo, kinds, level: ['overdue', 'returned'].includes(first) ? 'danger' : first === 'stale' ? 'muted' : 'warning',
      priority: ['overdue', 'returned', 'submitted', 'dueSoon', 'stale'].indexOf(first) };
  }).sort((a, b) => a.priority - b.priority || (memoDeadlineDate(a.memo)?.getTime() || 0) - (memoDeadlineDate(b.memo)?.getTime() || 0) || Number(a.memo.id) - Number(b.memo.id));
}

function dashboardStatusBadges(memo, now = new Date()) {
  const status = memoDeliveryStatus(memo);
  const main = memo.completed ? 'completed' : status === 'submitted' ? 'submitted' : status === 'returned' ? 'returned' : 'pending';
  const keys = [main, ...dashboardMemoRisks(memo, now).filter((key) => key !== main)];
  return keys.map((key) => `<span class="dashboard-task-badge badge-${key}">${dashboardTaskFilters[key]}</span>`).join('');
}

function renderDashboardRisks() {
  const list = $('dashboardRiskList');
  if (!list) return;
  const now = new Date();
  const filter = state.dashboardRiskFilter;
  const counts = dashboardFilterCounts(dashboardMemos(), now);
  $('dashboardRiskFilters').innerHTML = dashboardRiskKinds.map((key) => `<button type="button" data-dashboard-risk-filter="${key}" class="dashboard-risk-filter ${key === filter ? 'active' : ''} ${counts[key] === 0 ? 'is-zero' : ''}" aria-pressed="${key === filter}">${key === 'risk' ? '全部' : dashboardTaskFilters[key]} <span>${counts[key]}</span></button>`).join('');
  const allRisks = dashboardRiskEntries(filter, now);
  const risks = allRisks.slice(0, 6);
  list.innerHTML = risks.length
    ? risks.map(({ memo, level }) => {
      const rel = dashboardRelativeTimeInfo(memo, now);
      return `
      <button type="button" class="dashboard-risk-item risk-${level}" data-memo-id="${memo.id}" title="${escapeHtml(memo.title || '无标题任务')} · 点击查看并处理">
        <div class="dashboard-risk-header">
          <span class="dashboard-risk-title">${escapeHtml(memo.title || '无标题任务')}</span>
          <span class="dashboard-task-badges">${dashboardStatusBadges(memo, now)}</span>
        </div>
        <div class="dashboard-risk-meta">
          <span class="risk-meta-user"><i class="far fa-user"></i> ${escapeHtml(dashboardOwnerName(memo))}</span>
          <span class="risk-time-chip ${rel.cls}"><i class="far fa-clock"></i> ${escapeHtml(rel.text)}</span>
          <span class="risk-meta-action">处理 <i class="fas fa-angle-right"></i></span>
        </div>
      </button>
    `;
    }).join('')
    : `<div class="dashboard-empty"><i class="fas fa-check-circle" style="font-size:1.5rem;margin-bottom:6px;color:#10b981;opacity:0.75;display:block;"></i>当前范围内暂无${filter === 'risk' ? '待跟进' : dashboardTaskFilters[filter]}事项</div>`;
  $('dashboardRiskFooter').innerHTML = `<span>${allRisks.length > risks.length ? `前 ${risks.length} / 共 ${allRisks.length} 项` : `共 ${allRisks.length} 项`}</span><button type="button" class="dashboard-link" data-dashboard-list-filter="${filter}">打开完整清单 <i class="fas fa-angle-right" aria-hidden="true"></i></button>`;
}

function openDashboardTaskList(filter = 'all', { ownerId = null, date = '' } = {}) {
  if (!canManageWorkspace() || !Object.hasOwn(dashboardTaskFilters, filter)) return;
  state.dashboardTaskFilter = filter;
  state.dashboardTaskOwnerId = ownerId ? Number(ownerId) : null;
  state.dashboardTaskDate = date ? String(date) : '';
  state.dashboardTaskQuery = '';
  state.dashboardTaskLimit = 25;
  if ($('dashboardTaskSearch')) $('dashboardTaskSearch').value = '';
  renderDashboardTaskList();
  showDialog('dashboardTaskModal', 'closeDashboardTaskModal');
  if ($('dashboardTaskList')) $('dashboardTaskList').scrollTop = 0;
}

function openDashboardUserDrawer(userId) {
  if (!canManageWorkspace()) return;
  const uid = Number(userId);
  if (!uid) return;
  const now = new Date();
  const uMemos = dashboardMemos().filter((m) => Number(m.ownerId) === uid);
  const hasSubmitted = uMemos.some((m) => !m.completed && memoDeliveryStatus(m) === 'submitted');
  const hasOverdue = uMemos.some((m) => isOverdueMemo(m, now));
  const hasPending = uMemos.some((m) => !m.completed);
  const initialFilter = hasSubmitted ? 'submitted' : hasOverdue ? 'overdue' : hasPending ? 'pending' : 'all';
  openDashboardTaskList(initialFilter, { ownerId: uid });
}

function openDashboardDateDrawer(dateStr) {
  if (!canManageWorkspace() || !dateStr) return;
  openDashboardTaskList('all', { date: dateStr });
}

function closeDashboardTaskList() {
  hideDialog('dashboardTaskModal');
}

function setDashboardTaskFilter(filter) {
  if (!canManageWorkspace() || !Object.hasOwn(dashboardTaskFilters, filter)) return;
  state.dashboardTaskFilter = filter;
  state.dashboardTaskLimit = 25;
  renderDashboardTaskList();
  $('dashboardTaskList').scrollTop = 0;
}

function renderDashboardTaskList() {
  if (!canManageWorkspace()) return;
  const list = $('dashboardTaskList');
  if (!list) return;
  const scrollTop = list.scrollTop;
  const focusedFilter = document.activeElement?.closest('#dashboardTaskFilters [data-dashboard-task-filter]')?.dataset.dashboardTaskFilter;
  const now = new Date();
  let scopedMemos = dashboardMemos();
  const ownerId = state.dashboardTaskOwnerId;
  const targetDate = state.dashboardTaskDate;
  const targetUser = ownerId ? state.users.find((u) => Number(u.id) === Number(ownerId)) : null;

  if (ownerId) {
    scopedMemos = scopedMemos.filter((m) => Number(m.ownerId) === Number(ownerId));
  }
  if (targetDate) {
    scopedMemos = scopedMemos.filter((m) => m.date === targetDate);
  }

  const contextBar = $('dashboardTaskContextBar');
  if (contextBar) {
    if (ownerId && targetUser) {
      contextBar.hidden = false;
      contextBar.innerHTML = `
        <span class="dash-ctx-info"><i class="fas fa-user-check"></i> ${escapeHtml(targetUser.displayName)}（${escapeHtml(displayUserRole(targetUser))}）</span>
        <div class="dash-ctx-actions">
          <button type="button" class="dash-ctx-btn" data-dash-ctx-action="weekly" data-user-id="${targetUser.id}"><i class="fas fa-calendar-week"></i> 查看TA周计划</button>
          <button type="button" class="dash-ctx-btn" data-dash-ctx-action="calendar" data-user-id="${targetUser.id}"><i class="fas fa-calendar-alt"></i> 去TA月历</button>
          <button type="button" class="dash-ctx-btn" data-dash-ctx-action="clear"><i class="fas fa-times"></i> 切换全员</button>
        </div>
      `;
    } else if (targetDate) {
      contextBar.hidden = false;
      contextBar.innerHTML = `
        <span class="dash-ctx-info"><i class="fas fa-calendar-day"></i> 日期筛选：${escapeHtml(targetDate)}</span>
        <div class="dash-ctx-actions">
          <button type="button" class="dash-ctx-btn" data-dash-ctx-action="clear"><i class="fas fa-times"></i> 查看全月</button>
        </div>
      `;
    } else {
      contextBar.hidden = true;
      contextBar.innerHTML = '';
    }
  }

  const counts = dashboardFilterCounts(scopedMemos, now);
  const filter = state.dashboardTaskFilter;
  const query = state.dashboardTaskQuery.toLocaleLowerCase();
  const matches = scopedMemos.filter((memo) => dashboardMatchesFilter(memo, filter, now)
    && (!query || [memo.title, dashboardOwnerName(memo)].some((value) => String(value || '').toLocaleLowerCase().includes(query))))
    .sort((a, b) => Number(Boolean(a.completed)) - Number(Boolean(b.completed)) || (memoDeadlineDate(a)?.getTime() || 0) - (memoDeadlineDate(b)?.getTime() || 0) || Number(a.id) - Number(b.id));
  const visible = matches.slice(0, state.dashboardTaskLimit);
  const scopePrefix = targetUser ? `${targetUser.displayName} · ` : (targetDate ? `${targetDate} · ` : '');
  $('dashboardTaskTitle').textContent = `${scopePrefix}${dashboardTaskFilters[filter]}清单`;
  $('dashboardTaskSubtitle').textContent = `${leaderboardPeriodText()} · 共 ${matches.length} 项${query ? '匹配搜索' : ''}`;
  $('dashboardTaskFilters').innerHTML = Object.entries(dashboardTaskFilters).map(([key, label]) => `<button type="button" data-dashboard-task-filter="${key}" class="dashboard-risk-filter ${key === filter ? 'active' : ''} ${counts[key] === 0 ? 'is-zero' : ''}" aria-pressed="${key === filter}">${label} <span>${counts[key]}</span></button>`).join('');
  const select = $('dashboardTaskFilterSelect');
  select.innerHTML = Object.entries(dashboardTaskFilters).map(([key, label]) => `<option value="${key}">${label}（${counts[key]}）</option>`).join('');
  select.value = filter;
  list.innerHTML = visible.length ? visible.map((memo) => {
    const status = memoDeliveryStatus(memo);
    const rel = dashboardRelativeTimeInfo(memo, now);
    const note = status === 'submitted' && memo.actualDeliverable ? `已提交成果：${memo.actualDeliverable}`
      : status === 'returned' && memo.reviewComment ? `退回修改意见：${memo.reviewComment}` : '';
    return `<div role="listitem"><button type="button" class="dashboard-task-row" id="dashboardTaskMemo${memo.id}" data-dashboard-memo-id="${memo.id}">
      <span class="dashboard-task-row-top"><strong>${escapeHtml(memo.title || '无标题任务')}</strong><span class="dashboard-task-row-action">${memo.rolloverToId ? '查看详情' : '查看 / 批阅'} <i class="fas fa-angle-right" aria-hidden="true"></i></span></span>
      <span class="dashboard-task-row-meta"><span><i class="far fa-user"></i> ${escapeHtml(dashboardOwnerName(memo))}</span><span>${escapeHtml(memo.date)}（${escapeHtml(rel.text)}）</span></span>
      <span class="dashboard-task-badges">${dashboardStatusBadges(memo, now)}${memo.rolloverToId ? '<span class="dashboard-task-badge badge-stale">已转期</span>' : ''}</span>
      ${note ? `<span class="dashboard-task-row-note">${escapeHtml(note)}</span>` : ''}</button></div>`;
  }).join('') : `<div class="dashboard-task-empty"><i class="fas fa-${query ? 'search' : 'check-circle'}" aria-hidden="true"></i><strong>${query ? '没有匹配的事项' : '当前分类暂无事项'}</strong><span>${query ? '可以换一个关键词重新搜索' : '可点击上方其他状态标签切换查看'}</span></div>`;
  list.scrollTop = scrollTop;
  $('dashboardTaskCount').textContent = `已显示 ${visible.length} / ${matches.length} 项`;
  $('dashboardTaskMore').hidden = visible.length >= matches.length;
  if (focusedFilter) $('dashboardTaskFilters').querySelector(`[data-dashboard-task-filter="${focusedFilter}"]`)?.focus({ preventScroll: true });
}

function dashboardTrendDays() {
  const { start, end } = visiblePeriodRange();
  const today = new Date();
  const trendEnd = today >= start && today <= end ? today : end;
  const days = [];
  for (let index = 13; index >= 0; index -= 1) {
    const day = new Date(trendEnd);
    day.setDate(trendEnd.getDate() - index);
    if (day >= start && day <= end) days.push(day);
  }
  return days;
}

function renderDashboardTrend() {
  const box = $('dashboardTrend');
  if (!box) return;
  const memos = dashboardMemos();
  const days = dashboardTrendDays();
  const today = new Date();
  const todayKey = dateKey(today);
  const weekDays = ['日', '一', '二', '三', '四', '五', '六'];
  const rows = days.map((day) => {
    const key = dateKey(day);
    const total = memos.filter((memo) => memo.date === key).length;
    const completed = memos.filter((memo) => memo.date === key && memo.completed).length;
    const isToday = key === todayKey;
    const dow = day.getDay();
    return {
      key,
      label: `${day.getMonth() + 1}/${day.getDate()}`,
      weekLabel: `周${weekDays[dow]}`,
      isWeekend: dow === 0 || dow === 6,
      total,
      completed,
      isToday
    };
  });

  const periodTotal = rows.reduce((sum, r) => sum + r.total, 0);
  const periodDone = rows.reduce((sum, r) => sum + r.completed, 0);
  const periodRate = periodTotal > 0 ? Math.round((periodDone / periodTotal) * 100) : 0;
  if ($('dashboardTrendSummary')) {
    $('dashboardTrendSummary').textContent = periodTotal > 0
      ? `14日排期 ${periodTotal} 项 · 完成 ${periodDone} 项（${periodRate}%）`
      : '近 14 天暂无排期记录';
  }

  const maxTotal = Math.max(1, ...rows.map((row) => row.total));
  if (!rows.some((row) => row.total > 0)) {
    box.innerHTML = '<div class="dashboard-empty"><i class="fas fa-chart-bar" style="font-size:2rem;margin-bottom:8px;opacity:0.4;display:block;"></i>当前范围内暂无可展示趋势</div>';
    return;
  }

  box.innerHTML = `
    <div class="dash-vchart-wrap">
      <div class="dash-vchart-legend">
        <div class="dash-legend-items">
          <span class="dash-legend-item"><span class="dash-legend-dot is-all"></span>当日全清</span>
          <span class="dash-legend-item"><span class="dash-legend-dot is-done"></span>已完成</span>
          <span class="dash-legend-item"><span class="dash-legend-dot is-gap"></span>未完缺口</span>
        </div>
        <span>点击柱体查看当日清单</span>
      </div>
      <div class="dash-vchart-grid">
        ${rows.map((row) => {
          const totalHeightPct = row.total > 0 ? Math.max(10, Math.round((row.total / maxTotal) * 100)) : 0;
          const doneOfTotalPct = row.total > 0 ? Math.round((row.completed / row.total) * 100) : 0;
          const isAllDone = row.total > 0 && row.completed === row.total;
          const numText = row.total > 0 ? `${row.completed}/${row.total}` : '·';
          return `
            <button type="button" class="dash-vcol ${row.isToday ? 'is-today' : ''} ${isAllDone ? 'is-all-done' : ''} ${row.isWeekend ? 'is-weekend' : ''}" data-dashboard-date="${row.key}" title="${row.label}（${row.weekLabel}）：已完成 ${row.completed} / 总排期 ${row.total} 项（点击查看明细）">
              <span class="dash-vcol-num">${numText}</span>
              <span class="dash-vcol-stage">
                <span class="dash-vbar-total ${row.total === 0 ? 'is-empty' : ''}" style="--total-h:${totalHeightPct}%">
                  <span class="dash-vbar-done" style="--done-pct:${doneOfTotalPct}%"></span>
                </span>
              </span>
              <span class="dash-vcol-date">${escapeHtml(row.label)}</span>
              <span class="dash-vcol-week">${row.isToday ? '<span class="dash-today-pill">今</span>' : escapeHtml(row.weekLabel)}</span>
            </button>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

function renderDashboard() {
  const page = $('dashboardPage');
  if (!page || !canManageWorkspace()) return;
  const period = leaderboardPeriodText();
  const summary = dashboardSummary();
  if ($('dashboardTitle')) $('dashboardTitle').textContent = `${period} 研发进度总览`;
  if ($('dashboardPeriodLabel')) $('dashboardPeriodLabel').textContent = period;
  if ($('dashboardSubtitle')) {
    $('dashboardSubtitle').textContent = `共 ${summary.activeUsers} 名成员参与 · 已完成 ${summary.completed} / ${summary.total} 项（达成率 ${summary.rate}%）`;
  }
  renderDashboardMetrics(summary);
  renderDashboardUserLoad(dashboardUserRows());
  renderDashboardRisks();
  renderDashboardTrend();
  if ($('dashboardTaskModal')?.classList.contains('active')) renderDashboardTaskList();
}

function setLeaderboardMode(mode) {
  state.leaderboardMode = mode === 'cards' ? 'cards' : 'strip';
  try { localStorage.setItem('calendarLeaderboardMode', state.leaderboardMode); } catch (_) {}
  renderTeamLeaderboard();
}

function renderTeamLeaderboard() {
  const section = $('teamLeaderboard');
  if (!section) return;
  const visible = canManageWorkspace() && state.activeView === 'calendar';
  section.hidden = !visible;
  if (!visible) return;

  const isStrip = state.leaderboardMode !== 'cards';
  section.classList.toggle('is-strip-mode', isStrip);
  const stripBar = $('leaderboardStripBar');
  const cardsPanel = $('leaderboardCardsPanel');
  if (cardsPanel) cardsPanel.hidden = isStrip;

  const rows = leaderboardRows();
  const body = $('leaderboardBody');
  const champion = $('leaderboardChampion');
  const title = $('leaderboardTitle');
  const subtitle = $('leaderboardSubtitle');
  const period = leaderboardPeriodText();
  if (title) title.textContent = `${period} 完成榜`;
  if (subtitle) subtitle.textContent = '点击成员筛选其日历，再次点击同一成员可恢复全员视图';

  if (stripBar) {
    const allActive = String(state.selectedUserId) === 'all';
    const pillsHtml = rows.length
      ? rows.map((row, idx) => {
          const rank = idx + 1;
          const medal = rank === 1 ? '👑 ' : rank === 2 ? '🥈 ' : rank === 3 ? '🥉 ' : '';
          const isSelected = String(row.user.id) === String(state.selectedUserId);
          return `<button type="button" class="lb-strip-pill ${isSelected ? 'active' : ''} ${row.rate === 100 ? 'is-100' : ''}" data-lb-user-id="${row.user.id}" title="${escapeHtml(row.user.displayName)}：已完成 ${row.completed}/${row.total} 项（待办 ${row.pending}）· 点击筛选/取消">
            <span>${medal}${escapeHtml(row.user.displayName)}</span>
            <span class="lb-pill-rate">${row.rate}%</span>
          </button>`;
        }).join('')
      : '<span style="font-size:12px;color:var(--ui-text-muted);">当前月份暂无任务统计</span>';

    stripBar.innerHTML = `
      <span class="lb-strip-label"><i class="fas fa-trophy"></i> ${escapeHtml(period)}榜</span>
      <div class="lb-strip-pills">
        <button type="button" class="lb-strip-pill ${allActive ? 'active' : ''}" data-lb-user-id="all" title="显示全部成员的工作日历">
          <span>全部成员</span>
        </button>
        ${pillsHtml}
      </div>
      <button type="button" class="lb-strip-expand-btn" data-lb-mode="cards" title="展开详细荣誉卡片榜单">
        <span>展开榜单</span> <i class="fas fa-chevron-down"></i>
      </button>
    `;
    stripBar.querySelector('.lb-strip-expand-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      setLeaderboardMode('cards');
    });
  }

  if (isStrip) return;

  if (!rows.length) {
    if (body) body.className = 'leaderboard-body columns-1';
    if (champion) {
      champion.classList.remove('leaderboard-clickable');
      champion.removeAttribute('data-user-id');
      champion.removeAttribute('title');
      champion.innerHTML = `
        <span class="champion-crown">🏆</span>
        <div>
          <div class="champion-label">暂未产生冠军</div>
          <strong>等待任务完成</strong>
        </div>
      `;
    }
    if (body) body.innerHTML = '<div class="leaderboard-empty">当前月份范围内暂无可统计任务</div>';
    return;
  }

  const leader = rows[0];
  if (champion) {
    champion.classList.add('leaderboard-clickable');
    champion.dataset.userId = String(leader.user.id);
    champion.title = `点击筛选/恢复 ${leader.user.displayName} 的日历`;
    champion.innerHTML = `
      <span class="champion-crown">🏆</span>
      <div>
        <div class="champion-label">当前领先</div>
        <strong>${escapeHtml(leader.user.displayName)} · ${leader.rate}%</strong>
      </div>
    `;
  }

  if (!body) return;
  const isExpanded = state.leaderboardExpanded === true;
  const shouldFold = rows.length > 4;
  const displayRows = (shouldFold && !isExpanded) ? rows.slice(0, 4) : rows;
  const columnCount = Math.min(4, Math.max(1, displayRows.length));
  body.className = `leaderboard-body columns-${columnCount}`;
  const cardsHtml = displayRows.map((row, index) => {
    const rank = index + 1;
    const isComplete = row.rate === 100;
    const isSelected = String(row.user.id) === String(state.selectedUserId);
    const medalIcon = rank === 1 ? '<span class="rank-crown-mini" title="第1名 冠军">👑</span>' : (rank === 2 ? '<span class="rank-crown-mini" title="第2名 亚军">🥈</span>' : (rank === 3 ? '<span class="rank-crown-mini" title="第3名 季军">🥉</span>' : ''));
    return `
      <div class="leaderboard-card rank-${rank} ${isComplete ? 'is-complete' : ''} ${isSelected ? 'active' : ''}" data-user-id="${row.user.id}" title="${isSelected ? '再次点击恢复全部成员日历' : `点击查看 ${escapeHtml(row.user.displayName)} 的日历`}" style="--leaderboard-rate:${row.rate}%">
        <div class="leaderboard-card-head">
          <span class="leaderboard-rank">${rank}</span>
          <div class="leaderboard-person">
            <div class="leaderboard-name">${escapeHtml(row.user.displayName)} ${medalIcon}</div>
            <div class="leaderboard-role">${escapeHtml(displayUserRole(row.user))} · ${escapeHtml(row.user.departmentName || '')}</div>
          </div>
          <div class="leaderboard-rate">${row.rate}%</div>
        </div>
        <div class="leaderboard-bar"><div class="leaderboard-bar-fill"></div></div>
        <div class="leaderboard-stats">
          <span class="stat-completed"><i class="fas fa-check-circle"></i> 完成 ${row.completed}/${row.total}</span>
          <span class="stat-pending">${row.pending > 0 ? `<i class="far fa-clock"></i> 未完成 ${row.pending}` : '<i class="fas fa-check-double"></i> 全部完成'}</span>
        </div>
      </div>
    `;
  }).join('');

  body.innerHTML = cardsHtml;

  const existingToggle = cardsPanel?.querySelector('.leaderboard-toggle-wrap') || section.querySelector('.leaderboard-toggle-wrap');
  if (existingToggle) existingToggle.remove();

  if (shouldFold && cardsPanel) {
    const toggleWrap = document.createElement('div');
    toggleWrap.className = 'leaderboard-toggle-wrap';
    toggleWrap.innerHTML = `
      <button type="button" class="leaderboard-toggle-btn" id="btnToggleLeaderboard">
        ${isExpanded ? '收起更多成员 <i class="fas fa-chevron-up"></i>' : `展开全部成员 (${rows.length}人) <i class="fas fa-chevron-down"></i>`}
      </button>
    `;
    cardsPanel.appendChild(toggleWrap);
    toggleWrap.querySelector('#btnToggleLeaderboard')?.addEventListener('click', (e) => {
      e.stopPropagation();
      state.leaderboardExpanded = !state.leaderboardExpanded;
      renderTeamLeaderboard();
    });
  }
}

async function openDashboardMemo(memoId) {
  if (!canManageWorkspace()) return;
  const memo = dashboardMemos().find((item) => String(item.id) === String(memoId));
  if (!memo) { showGlobalToast('事项已更新，请刷新后重新查看', 'info'); return; }
  state.dashboardReturnScrollY = window.scrollY;
  await openMemoModal(memoId, memo.date);
  if (!$('memoModal').classList.contains('active')) state.dashboardReturnScrollY = null;
}

function jumpToUserCalendar(userId, { allowToggleOff = false } = {}) {
  if (!canManageWorkspace()) return;
  const wasOnCalendar = state.activeView === 'calendar';
  state.activeView = 'calendar';

  if (String(userId) === 'all' || (allowToggleOff && wasOnCalendar && String(state.selectedUserId) === String(userId))) {
    state.selectedUserId = 'all';
  } else {
    const user = state.users.find((item) => String(item.id) === String(userId));
    if (!user) return;
    state.selectedUserId = String(user.id);
  }

  const memberSelect = $('serverMemberSelect');
  if (memberSelect) memberSelect.value = state.selectedUserId;
  renderCustomMemberOptions();

  const searchInput = $('searchInput');
  if (searchInput?.value && !wasOnCalendar) {
    searchInput.value = '';
    if ($('clearSearch')) $('clearSearch').style.display = 'none';
  }

  refreshMemoViews();
  if (!wasOnCalendar) {
    window.requestAnimationFrame(() => {
      $('multiMonthCalendar')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
}

function memoOwnerSuffix(memo) {
  return state.selectedUserId === 'all' && memo.ownerName ? `（${memo.ownerName}）` : '';
}

function memoFullTitle(memo) {
  return `${memo.title || '无标题'}${memoOwnerSuffix(memo)}`;
}

function memoDisplayTitle(memo) {
  const title = memo.title || '无标题';
  const suffix = memoOwnerSuffix(memo);
  const limit = state.monthsToShow > 4 ? 5 : 15;
  if (!suffix) return title.length > limit ? `${title.slice(0, limit)}...` : title;
  const fullTitle = `${title}${suffix}`;
  if (fullTitle.length <= limit) return fullTitle;
  const titleLimit = Math.max(1, limit - suffix.length - 3);
  return `${title.slice(0, titleLimit)}...${suffix}`;
}

function sortCalendarDayMemos(memos) {
  return [...memos].sort((a, b) => {
    const aDone = Number(Boolean(a.completed));
    const bDone = Number(Boolean(b.completed));
    if (aDone !== bDone) return aDone - bDone;
    if (!aDone) {
      const aOverdue = Number(Boolean(isOverdueMemo(a)));
      const bOverdue = Number(Boolean(isOverdueMemo(b)));
      if (aOverdue !== bOverdue) return bOverdue - aOverdue;
    }
    return String(a.ownerName || '').localeCompare(String(b.ownerName || ''), 'zh-CN')
      || String(a.title || '').localeCompare(String(b.title || ''), 'zh-CN')
      || Number(a.id || 0) - Number(b.id || 0);
  });
}

function createProgressCircle(percent, index) {
  return `
    <div class="month-progress">
      <div class="progress-circle" id="progressCircle${index}">
        <svg viewBox="0 0 36 36">
          <path class="progress-circle-bg" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"></path>
          <path class="progress-circle-fill" stroke-dasharray="${percent}, 100" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"></path>
        </svg>
        <div class="progress-percent">${percent}%</div>
      </div>
    </div>
  `;
}

const cnCalendarInfoCache = new Map();
const cnLunarFormatter = (() => {
  try {
    return new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'short', day: 'numeric' });
  } catch (_) {
    return null;
  }
})();

const CN_LUNAR_DAY_NAMES = [
  '',
  '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'
];

const CN_SOLAR_TERM_NAMES = [
  '小寒', '大寒', '立春', '雨水', '惊蛰', '春分',
  '清明', '谷雨', '立夏', '小满', '芒种', '夏至',
  '小暑', '大暑', '立秋', '处暑', '白露', '秋分',
  '寒露', '霜降', '立冬', '小雪', '大雪', '冬至'
];

const CN_SOLAR_TERM_C21 = [
  5.4055, 20.12, 3.87, 18.73, 5.63, 20.646,
  4.81, 20.1, 5.52, 21.04, 5.678, 21.37,
  7.108, 22.83, 7.5, 23.13, 7.646, 23.042,
  8.318, 23.438, 7.438, 22.36, 7.18, 21.94
];

// 国务院法定节假日（休）与调休补班（班）精确表（2024-2027）
const CN_STATUTORY_SCHEDULE = {
  // 2024
  '2024-01-01': { badge: '休', name: '元旦' },
  '2024-02-04': { badge: '班', name: '春节补班' },
  '2024-02-10': { badge: '休', name: '春节' },
  '2024-02-11': { badge: '休', name: '春节' },
  '2024-02-12': { badge: '休', name: '春节' },
  '2024-02-13': { badge: '休', name: '春节' },
  '2024-02-14': { badge: '休', name: '春节' },
  '2024-02-15': { badge: '休', name: '春节' },
  '2024-02-16': { badge: '休', name: '春节' },
  '2024-02-17': { badge: '休', name: '春节' },
  '2024-02-18': { badge: '班', name: '春节补班' },
  '2024-04-04': { badge: '休', name: '清明节' },
  '2024-04-05': { badge: '休', name: '清明节' },
  '2024-04-06': { badge: '休', name: '清明节' },
  '2024-04-07': { badge: '班', name: '清明补班' },
  '2024-04-28': { badge: '班', name: '五一补班' },
  '2024-05-01': { badge: '休', name: '劳动节' },
  '2024-05-02': { badge: '休', name: '劳动节' },
  '2024-05-03': { badge: '休', name: '劳动节' },
  '2024-05-04': { badge: '休', name: '劳动节' },
  '2024-05-05': { badge: '休', name: '劳动节' },
  '2024-05-11': { badge: '班', name: '五一补班' },
  '2024-06-08': { badge: '休', name: '端午节' },
  '2024-06-09': { badge: '休', name: '端午节' },
  '2024-06-10': { badge: '休', name: '端午节' },
  '2024-09-14': { badge: '班', name: '中秋补班' },
  '2024-09-15': { badge: '休', name: '中秋节' },
  '2024-09-16': { badge: '休', name: '中秋节' },
  '2024-09-17': { badge: '休', name: '中秋节' },
  '2024-09-29': { badge: '班', name: '国庆补班' },
  '2024-10-01': { badge: '休', name: '国庆节' },
  '2024-10-02': { badge: '休', name: '国庆节' },
  '2024-10-03': { badge: '休', name: '国庆节' },
  '2024-10-04': { badge: '休', name: '国庆节' },
  '2024-10-05': { badge: '休', name: '国庆节' },
  '2024-10-06': { badge: '休', name: '国庆节' },
  '2024-10-07': { badge: '休', name: '国庆节' },
  '2024-10-12': { badge: '班', name: '国庆补班' },

  // 2025（含最新增加除夕与五一假期规定）
  '2025-01-01': { badge: '休', name: '元旦' },
  '2025-01-26': { badge: '班', name: '春节补班' },
  '2025-01-28': { badge: '休', name: '除夕' },
  '2025-01-29': { badge: '休', name: '春节' },
  '2025-01-30': { badge: '休', name: '春节' },
  '2025-01-31': { badge: '休', name: '春节' },
  '2025-02-01': { badge: '休', name: '春节' },
  '2025-02-02': { badge: '休', name: '春节' },
  '2025-02-03': { badge: '休', name: '春节' },
  '2025-02-04': { badge: '休', name: '春节' },
  '2025-02-08': { badge: '班', name: '春节补班' },
  '2025-04-04': { badge: '休', name: '清明节' },
  '2025-04-05': { badge: '休', name: '清明节' },
  '2025-04-06': { badge: '休', name: '清明节' },
  '2025-04-27': { badge: '班', name: '五一补班' },
  '2025-05-01': { badge: '休', name: '劳动节' },
  '2025-05-02': { badge: '休', name: '劳动节' },
  '2025-05-03': { badge: '休', name: '劳动节' },
  '2025-05-04': { badge: '休', name: '劳动节' },
  '2025-05-05': { badge: '休', name: '劳动节' },
  '2025-05-31': { badge: '休', name: '端午节' },
  '2025-06-01': { badge: '休', name: '端午节' },
  '2025-06-02': { badge: '休', name: '端午节' },
  '2025-09-28': { badge: '班', name: '国庆补班' },
  '2025-10-01': { badge: '休', name: '国庆节' },
  '2025-10-02': { badge: '休', name: '国庆节' },
  '2025-10-03': { badge: '休', name: '国庆节' },
  '2025-10-04': { badge: '休', name: '国庆节' },
  '2025-10-05': { badge: '休', name: '国庆节' },
  '2025-10-06': { badge: '休', name: '中秋节' },
  '2025-10-07': { badge: '休', name: '国庆节' },
  '2025-10-08': { badge: '休', name: '国庆节' },
  '2025-10-11': { badge: '班', name: '国庆补班' },

  // 2026
  '2026-01-01': { badge: '休', name: '元旦' },
  '2026-01-02': { badge: '休', name: '元旦' },
  '2026-01-03': { badge: '休', name: '元旦' },
  '2026-01-04': { badge: '班', name: '元旦补班' },
  '2026-02-14': { badge: '班', name: '春节补班' },
  '2026-02-16': { badge: '休', name: '除夕' },
  '2026-02-17': { badge: '休', name: '春节' },
  '2026-02-18': { badge: '休', name: '春节' },
  '2026-02-19': { badge: '休', name: '春节' },
  '2026-02-20': { badge: '休', name: '春节' },
  '2026-02-21': { badge: '休', name: '春节' },
  '2026-02-22': { badge: '休', name: '春节' },
  '2026-02-23': { badge: '休', name: '春节' },
  '2026-02-28': { badge: '班', name: '春节补班' },
  '2026-04-04': { badge: '休', name: '清明节' },
  '2026-04-05': { badge: '休', name: '清明节' },
  '2026-04-06': { badge: '休', name: '清明节' },
  '2026-04-26': { badge: '班', name: '五一补班' },
  '2026-05-01': { badge: '休', name: '劳动节' },
  '2026-05-02': { badge: '休', name: '劳动节' },
  '2026-05-03': { badge: '休', name: '劳动节' },
  '2026-05-04': { badge: '休', name: '劳动节' },
  '2026-05-05': { badge: '休', name: '劳动节' },
  '2026-05-09': { badge: '班', name: '五一补班' },
  '2026-06-19': { badge: '休', name: '端午节' },
  '2026-06-20': { badge: '休', name: '端午节' },
  '2026-06-21': { badge: '休', name: '端午节' },
  '2026-09-20': { badge: '班', name: '国庆补班' },
  '2026-09-25': { badge: '休', name: '中秋节' },
  '2026-09-26': { badge: '休', name: '中秋节' },
  '2026-09-27': { badge: '休', name: '中秋节' },
  '2026-10-01': { badge: '休', name: '国庆节' },
  '2026-10-02': { badge: '休', name: '国庆节' },
  '2026-10-03': { badge: '休', name: '国庆节' },
  '2026-10-04': { badge: '休', name: '国庆节' },
  '2026-10-05': { badge: '休', name: '国庆节' },
  '2026-10-06': { badge: '休', name: '国庆节' },
  '2026-10-07': { badge: '休', name: '国庆节' },
  '2026-10-10': { badge: '班', name: '国庆补班' },

  // 2027
  '2027-01-01': { badge: '休', name: '元旦' },
  '2027-01-02': { badge: '休', name: '元旦' },
  '2027-01-03': { badge: '休', name: '元旦' },
  '2027-02-05': { badge: '休', name: '除夕' },
  '2027-02-06': { badge: '休', name: '春节' },
  '2027-02-07': { badge: '休', name: '春节' },
  '2027-02-08': { badge: '休', name: '春节' },
  '2027-02-09': { badge: '休', name: '春节' },
  '2027-02-10': { badge: '休', name: '春节' },
  '2027-02-11': { badge: '休', name: '春节' },
  '2027-02-12': { badge: '休', name: '春节' },
  '2027-04-03': { badge: '休', name: '清明节' },
  '2027-04-04': { badge: '休', name: '清明节' },
  '2027-04-05': { badge: '休', name: '清明节' },
  '2027-05-01': { badge: '休', name: '劳动节' },
  '2027-05-02': { badge: '休', name: '劳动节' },
  '2027-05-03': { badge: '休', name: '劳动节' },
  '2027-05-04': { badge: '休', name: '劳动节' },
  '2027-05-05': { badge: '休', name: '劳动节' },
  '2027-06-09': { badge: '休', name: '端午节' },
  '2027-06-10': { badge: '休', name: '端午节' },
  '2027-06-11': { badge: '休', name: '端午节' },
  '2027-09-15': { badge: '休', name: '中秋节' },
  '2027-09-16': { badge: '休', name: '中秋节' },
  '2027-09-17': { badge: '休', name: '中秋节' },
  '2027-10-01': { badge: '休', name: '国庆节' },
  '2027-10-02': { badge: '休', name: '国庆节' },
  '2027-10-03': { badge: '休', name: '国庆节' },
  '2027-10-04': { badge: '休', name: '国庆节' },
  '2027-10-05': { badge: '休', name: '国庆节' },
  '2027-10-06': { badge: '休', name: '国庆节' },
  '2027-10-07': { badge: '休', name: '国庆节' }
};

const cnHolidaySyncedYears = new Set();
const cnHolidayFetchingYears = new Set();

// 启动时从本地缓存恢复已云端同步的国务院节假日安排
(() => {
  try {
    const raw = localStorage.getItem('calendarCnHolidays_v1');
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.schedule === 'object') {
      Object.assign(CN_STATUTORY_SCHEDULE, parsed.schedule);
    }
    const now = Date.now();
    if (parsed && typeof parsed.syncedAtByYear === 'object') {
      for (const [yr, ts] of Object.entries(parsed.syncedAtByYear)) {
        // 缓存有效期 24 小时，过期自动后台静默刷新
        if (now - Number(ts || 0) < 24 * 3600 * 1000) {
          cnHolidaySyncedYears.add(Number(yr));
        }
      }
    }
  } catch (_) {}
})();

async function ensureYearHolidaysLoaded(year) {
  const yr = Number(year);
  if (!yr || yr < 2020 || yr > 2099) return;
  if (cnHolidaySyncedYears.has(yr) || cnHolidayFetchingYears.has(yr)) return;
  cnHolidayFetchingYears.add(yr);

  const urls = [
    `https://fastly.jsdelivr.net/gh/NateScarlet/holiday-cn@master/${yr}.json`,
    `https://gcore.jsdelivr.net/gh/NateScarlet/holiday-cn@master/${yr}.json`,
    `https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/${yr}.json`,
    `https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/${yr}.json`
  ];

  for (const url of urls) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const res = await fetch(url, { signal: controller.signal, cache: 'no-cache' });
      clearTimeout(timer);
      if (!res.ok) continue;
      const data = await res.json();
      if (!data || !Array.isArray(data.days)) continue;

      let changed = false;
      data.days.forEach((item) => {
        const dStr = String(item?.date || '').slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dStr)) return;
        const badge = item.isOffDay ? '休' : '班';
        const baseName = String(item.name || '').trim() || (item.isOffDay ? '节假日' : '调休');
        const name = item.isOffDay ? baseName : (baseName.endsWith('补班') ? baseName : `${baseName}补班`);
        const prev = CN_STATUTORY_SCHEDULE[dStr];
        if (!prev || prev.badge !== badge || prev.name !== name) {
          CN_STATUTORY_SCHEDULE[dStr] = { badge, name };
          cnCalendarInfoCache.delete(dStr);
          changed = true;
        }
      });

      cnHolidaySyncedYears.add(yr);
      try {
        const raw = localStorage.getItem('calendarCnHolidays_v1');
        const parsed = raw ? JSON.parse(raw) : {};
        const syncedAtByYear = { ...(parsed.syncedAtByYear || {}), [yr]: Date.now() };
        localStorage.setItem('calendarCnHolidays_v1', JSON.stringify({
          schedule: CN_STATUTORY_SCHEDULE,
          syncedAtByYear
        }));
      } catch (_) {}

      if (changed && typeof renderCalendar === 'function') {
        renderCalendar();
      }
      break;
    } catch (_) {
      // 尝试下一个 CDN 节点，全部不可达时平滑使用本地内置表与算法兜底
    }
  }
  cnHolidayFetchingYears.delete(yr);
}

function getLunarParts(date) {
  if (!cnLunarFormatter) return { monthStr: '', dayNum: 0, dayStr: '' };
  try {
    const parts = cnLunarFormatter.formatToParts(date);
    const monthStr = parts.find((p) => p.type === 'month')?.value || '';
    const dayNum = Number(parts.find((p) => p.type === 'day')?.value || 0);
    const dayStr = CN_LUNAR_DAY_NAMES[dayNum] || '';
    return { monthStr, dayNum, dayStr };
  } catch (_) {
    return { monthStr: '', dayNum: 0, dayStr: '' };
  }
}

function getSolarTermForDate(year, month, day) {
  if (year < 2000 || year > 2099) return '';
  const y = year % 100;
  const mIdx = month - 1;
  const d1 = Math.floor(y * 0.2422 + CN_SOLAR_TERM_C21[mIdx * 2]) - Math.floor((y - 1) / 4);
  if (day === d1) return CN_SOLAR_TERM_NAMES[mIdx * 2];
  const d2 = Math.floor(y * 0.2422 + CN_SOLAR_TERM_C21[mIdx * 2 + 1]) - Math.floor((y - 1) / 4);
  if (day === d2) return CN_SOLAR_TERM_NAMES[mIdx * 2 + 1];
  return '';
}

function getChineseCalendarDayInfo(dateInput) {
  const date = dateInput instanceof Date ? dateInput : new Date(`${String(dateInput).slice(0, 10)}T00:00:00`);
  if (isNaN(date.getTime())) {
    return { badge: '', label: '', labelType: 'lunar', lunarFull: '', tooltip: '' };
  }
  const year = date.getFullYear();
  void ensureYearHolidaysLoaded(year);

  const key = dateKey(date);
  if (cnCalendarInfoCache.has(key)) {
    return cnCalendarInfoCache.get(key);
  }

  const month = date.getMonth() + 1;
  const day = date.getDate();
  const mmdd = `${pad(month)}-${pad(day)}`;

  const { monthStr: lunarMonth, dayNum: lunarDayNum, dayStr: lunarDay } = getLunarParts(date);
  const lunarFull = lunarMonth && lunarDay ? `农历${lunarMonth}${lunarDay}` : '';

  // 判断除夕（次日为正月初一）
  let isLunarNewYearEve = false;
  if (lunarMonth === '腊月' && lunarDayNum >= 29) {
    const nextDate = new Date(year, month - 1, day + 1);
    const nextLunar = getLunarParts(nextDate);
    if (nextLunar.monthStr === '正月' && nextLunar.dayNum === 1) {
      isLunarNewYearEve = true;
    }
  }

  // 传统农历节日
  let traditionalFestival = '';
  if (isLunarNewYearEve) traditionalFestival = '除夕';
  else if (lunarMonth === '正月' && lunarDayNum === 1) traditionalFestival = '春节';
  else if (lunarMonth === '正月' && lunarDayNum === 15) traditionalFestival = '元宵节';
  else if (lunarMonth === '二月' && lunarDayNum === 2) traditionalFestival = '龙抬头';
  else if (lunarMonth === '五月' && lunarDayNum === 5) traditionalFestival = '端午节';
  else if (lunarMonth === '七月' && lunarDayNum === 7) traditionalFestival = '七夕';
  else if (lunarMonth === '七月' && lunarDayNum === 15) traditionalFestival = '中元节';
  else if (lunarMonth === '八月' && lunarDayNum === 15) traditionalFestival = '中秋节';
  else if (lunarMonth === '九月' && lunarDayNum === 9) traditionalFestival = '重阳节';
  else if (lunarMonth === '腊月' && lunarDayNum === 8) traditionalFestival = '腊八节';
  else if (lunarMonth === '腊月' && lunarDayNum === 23) traditionalFestival = '北方小年';
  else if (lunarMonth === '腊月' && lunarDayNum === 24) traditionalFestival = '南方小年';

  // 公历常见节日
  let solarFestival = '';
  if (mmdd === '01-01') solarFestival = '元旦';
  else if (mmdd === '03-08') solarFestival = '妇女节';
  else if (mmdd === '05-01') solarFestival = '劳动节';
  else if (mmdd === '05-04') solarFestival = '青年节';
  else if (mmdd === '06-01') solarFestival = '儿童节';
  else if (mmdd === '09-10') solarFestival = '教师节';
  else if (mmdd === '10-01') solarFestival = '国庆节';

  // 二十四节气
  const solarTerm = getSolarTermForDate(year, month, day);
  if (solarTerm === '清明' && !solarFestival) {
    solarFestival = '清明节';
  }

  // 法定放假与调休安排
  let statutory = CN_STATUTORY_SCHEDULE[key] || null;
  if (!statutory) {
    // 未来年份通用法定假日兜底识别
    if (mmdd === '01-01') statutory = { badge: '休', name: '元旦' };
    else if (isLunarNewYearEve) statutory = { badge: '休', name: '除夕' };
    else if (lunarMonth === '正月' && lunarDayNum >= 1 && lunarDayNum <= 6) statutory = { badge: '休', name: '春节' };
    else if (solarTerm === '清明') statutory = { badge: '休', name: '清明节' };
    else if (month === 5 && day >= 1 && day <= 5) statutory = { badge: '休', name: '劳动节' };
    else if (lunarMonth === '五月' && lunarDayNum === 5) statutory = { badge: '休', name: '端午节' };
    else if (lunarMonth === '八月' && lunarDayNum === 15) statutory = { badge: '休', name: '中秋节' };
    else if (month === 10 && day >= 1 && day <= 7) statutory = { badge: '休', name: '国庆节' };
  }

  const badge = statutory?.badge || '';
  let label = '';
  let labelType = 'lunar';

  if (traditionalFestival || solarFestival) {
    label = traditionalFestival || solarFestival;
    labelType = 'festival';
  } else if (statutory?.badge === '休' && statutory?.name) {
    label = statutory.name;
    labelType = 'festival';
  } else if (solarTerm) {
    label = solarTerm;
    labelType = 'term';
  } else if (statutory?.badge === '班') {
    label = '补班';
    labelType = 'work';
  } else if (lunarDayNum === 1 && lunarMonth) {
    label = lunarMonth;
    labelType = 'lunar-month';
  } else {
    label = lunarDay || '';
    labelType = 'lunar';
  }

  const tooltipParts = [key];
  if (lunarFull) tooltipParts.push(lunarFull);
  if (traditionalFestival) tooltipParts.push(traditionalFestival);
  if (solarFestival && solarFestival !== traditionalFestival) tooltipParts.push(solarFestival);
  if (solarTerm && solarTerm !== '清明') tooltipParts.push(`节气：${solarTerm}`);
  if (statutory?.badge === '休') tooltipParts.push(`${statutory.name}（法定休假）`);
  else if (statutory?.badge === '班') tooltipParts.push(`${statutory.name}（调休上班）`);

  const info = {
    badge,
    holidayName: statutory?.name || '',
    festival: traditionalFestival || solarFestival || '',
    solarTerm,
    lunarMonth,
    lunarDay,
    lunarFull,
    label,
    labelType,
    tooltip: tooltipParts.join(' · ')
  };
  cnCalendarInfoCache.set(key, info);
  return info;
}

function createMonthCalendar(monthDate, index) {
  const visibleMemos = getVisibleMemos();
  const gridMemos = getCalendarGridMemos();
  const currentMonthKey = monthKey(monthDate);
  const monthMemos = visibleMemos.filter((memo) => memo.date && memo.date.startsWith(currentMonthKey));
  const completed = monthMemos.filter((memo) => memo.completed).length;
  const submittedCount = monthMemos.filter((memo) => !memo.completed && memoDeliveryStatus(memo) === 'submitted').length;
  const progressPercent = monthMemos.length ? Math.round((completed / monthMemos.length) * 100) : 0;
  const firstDay = new Date(monthDate.getFullYear(), monthDate.getMonth(), 1);
  const lastDay = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0);
  const today = dateKey(new Date());
  const selectedMember = (canManageWorkspace() && state.selectedUserId !== 'all')
    ? state.users.find((u) => String(u.id) === String(state.selectedUserId))
    : null;
  const searchVal = ($('searchInput')?.value || '').trim();
  const hasAnyFilter = Boolean(selectedMember || state.calendarStatusFilter !== 'all' || searchVal);

  // 预先建立按日期的 Map 索引（含前后跨月补位日期），保持 O(1) 查询性能
  const memosByDate = new Map();
  for (let i = 0; i < gridMemos.length; i++) {
    const memo = gridMemos[i];
    if (!memo?.date) continue;
    const list = memosByDate.get(memo.date);
    if (list) {
      list.push(memo);
    } else {
      memosByDate.set(memo.date, [memo]);
    }
  }

  const renderDayCell = (date, { isOtherMonth = false, showMonthPrefix = false } = {}) => {
    const key = dateKey(date);
    const cnInfo = getChineseCalendarDayInfo(date);
    const dayMemos = sortCalendarDayMemos(memosByDate.get(key) || []);
    const classes = ['calendar-day'];
    if (isOtherMonth) classes.push('other-month');
    if (key === today) classes.push('today');
    if (cnInfo.badge === '休') classes.push('is-cn-rest');
    else if (cnInfo.badge === '班') classes.push('is-cn-work');
    const dayLabel = showMonthPrefix
      ? `${date.getMonth() + 1}/${date.getDate()}`
      : String(date.getDate());
    const dayMemosIdAttr = isOtherMonth ? `data-day-memos="${key}"` : `id="dayMemos-${key}" data-day-memos="${key}"`;
    return `
      <div class="${classes.join(' ')}" data-date="${key}">
        <div class="day-number">
          <div class="day-number-left" title="${escapeHtml(cnInfo.tooltip)}">
            <span class="day-number-text" data-date="${key}" role="button" tabindex="0" aria-label="查看${key}的${dayMemos.length}条事项">${dayLabel}</span>
            ${key === today ? '<span class="cn-today-badge">今</span>' : ''}
            ${cnInfo.badge ? `<span class="cn-holiday-badge ${cnInfo.badge === '休' ? 'is-rest' : 'is-work'}">${cnInfo.badge}</span>` : ''}
            ${cnInfo.label ? `<span class="cn-day-sub is-${cnInfo.labelType}">${escapeHtml(cnInfo.label)}</span>` : ''}
          </div>
          <div class="day-number-actions">
            <button class="day-add" data-date="${key}" title="添加详细备忘录" aria-label="在${key}添加备忘录" type="button"><i class="fas fa-plus"></i></button>
            ${dayMemos.length ? `<button class="memo-count" title="查看当天全部事项" aria-label="查看${key}的${dayMemos.length}条事项" type="button">${dayMemos.length}</button>` : ''}
          </div>
        </div>
        <div class="day-memos" ${dayMemosIdAttr}>
          ${dayMemos.map((memo, memoIndex) => {
            const memoColor = memo.color || colors[memoIndex % colors.length] || colors[0];
            const hasOwner = Boolean(state.selectedUserId === 'all' && memo.ownerName);
            const dStatus = memoDeliveryStatus(memo);
            const dotColor = memo.completed
              ? '#10b981'
              : (dStatus === 'submitted' ? '#d97706' : (dStatus === 'returned' ? '#ef4444' : memoColor));
            const isOverdue = !memo.completed && isOverdueMemo(memo);
            const isReviewed = Boolean(memo.isReviewed || getMemoReactions(memo.id).isRead);
            const isLiked = Boolean(memo.isLiked || getMemoReactions(memo.id).isLiked);
            const deliveryPill = renderMemoDeliveryCellPill(memo);
            const stampIcons = (isReviewed ? '<i class="fas fa-check-double memo-cell-stamp read" title="管理员已阅" style="color:#10b981;font-size:10px;margin-left:3px;"></i>' : '') +
                               (isLiked ? '<i class="fas fa-thumbs-up memo-cell-stamp like" title="管理员点赞" style="color:#f59e0b;font-size:10px;margin-left:3px;"></i>' : '');
            return `
            <button class="day-memo-item ${memo.completed ? 'completed' : 'pending'} ${dStatus !== 'none' ? `delivery-${dStatus}` : ''} ${isOverdue ? 'is-overdue' : ''}" data-memo-id="${memo.id}" aria-label="${escapeHtml(memoFullTitle(memo))}" type="button" style="--memo-color:${escapeHtml(memoColor)}">
              <span class="memo-color-dot" style="background-color:${escapeHtml(dotColor)}"></span>
              ${deliveryPill}
              <span class="memo-title-text">${escapeHtml(memo.title || '无标题')}</span>
              ${stampIcons}
              ${hasOwner ? `<span class="memo-owner-pill">${escapeHtml(memo.ownerName)}</span>` : ''}
            </button>
          `;
          }).join('')}
        </div>
      </div>
    `;
  };

  const cells = [];

  for (let i = firstDay.getDay(); i > 0; i--) {
    const day = new Date(monthDate.getFullYear(), monthDate.getMonth(), 1 - i);
    cells.push(renderDayCell(day, { isOtherMonth: true, showMonthPrefix: cells.length === 0 }));
  }

  for (let i = 1; i <= lastDay.getDate(); i++) {
    const date = new Date(monthDate.getFullYear(), monthDate.getMonth(), i);
    cells.push(renderDayCell(date, { isOtherMonth: false }));
  }

  const targetCellCount = cells.length <= 35 ? 35 : 42;
  while (cells.length < targetCellCount) {
    const next = cells.length - (firstDay.getDay() + lastDay.getDate()) + 1;
    const nextDate = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, next);
    cells.push(renderDayCell(nextDate, { isOtherMonth: true, showMonthPrefix: next === 1 }));
  }

  return `
    <div class="month-calendar card ${state.monthsToShow > 4 ? 'small' : ''}" id="monthCalendar${index}" data-month="${monthDate.getMonth()}" data-year="${monthDate.getFullYear()}">
      <div class="month-header card-header">
        <div class="month-title">${monthDate.getFullYear()}年 ${monthNames[monthDate.getMonth()]}</div>
        <div class="month-right-area">
          ${index === 0 && hasAnyFilter ? `<button type="button" class="cal-reset-filter-pill" data-action="reset-calendar-filters" title="清除当前人员、状态及搜索筛选条件"><i class="fas fa-filter"></i> ${selectedMember ? escapeHtml(selectedMember.displayName) : '筛选中'} <i class="fas fa-times"></i></button>` : ''}
          <div class="month-stats" id="monthStats${index}">
            <button class="stat-item total ${state.calendarStatusFilter === 'all' ? 'active' : ''}" data-status-filter="all" title="显示全部任务" aria-label="显示全部${monthMemos.length}条任务" type="button"><i class="fas fa-tasks"></i><span class="stat-count-total">${monthMemos.length}</span></button>
            ${(submittedCount > 0 || state.calendarStatusFilter === 'submitted') ? `<button class="stat-item submitted ${state.calendarStatusFilter === 'submitted' ? 'active' : ''}" data-status-filter="submitted" title="只显示已交成果待验收的任务" aria-label="只显示待验收${submittedCount}条任务" type="button"><i class="fas fa-box-open"></i><span class="stat-count-submitted">${submittedCount}</span></button>` : ''}
            <button class="stat-item completed ${state.calendarStatusFilter === 'completed' ? 'active' : ''}" data-status-filter="completed" title="只显示已完成任务" aria-label="只显示已完成${completed}条任务" type="button"><i class="fas fa-check-circle"></i><span class="stat-count-completed">${completed}</span></button>
            <button class="stat-item pending ${state.calendarStatusFilter === 'pending' ? 'active' : ''}" data-status-filter="pending" title="只显示未完成任务" aria-label="只显示未完成${monthMemos.length - completed}条任务" type="button"><i class="fas fa-clock"></i><span class="stat-count-pending">${monthMemos.length - completed}</span></button>
          </div>
          ${createProgressCircle(progressPercent, index)}
          ${monthMemos.length === 0
            ? `<button class="complete-all-btn empty-disabled" data-month="${monthKey(monthDate)}" type="button" disabled title="本月暂无任务"><i class="fas fa-inbox"></i> 暂无事项</button>`
            : (monthMemos.length - completed === 0
              ? `<button class="complete-all-btn all-completed" data-month="${monthKey(monthDate)}" type="button" disabled title="本月任务已全部完成"><i class="fas fa-check-circle"></i> 全部已完成</button>`
              : `<button class="complete-all-btn active" data-month="${monthKey(monthDate)}" type="button" title="点击将本月所有未完成事项一键标记为完成"><i class="fas fa-check-double"></i> 一键完成</button>`
            )}
        </div>
      </div>
      <div class="weekdays"><div>日</div><div>一</div><div>二</div><div>三</div><div>四</div><div>五</div><div>六</div></div>
      <div class="calendar-grid" id="calendarGrid${index}">${cells.join('')}</div>
    </div>
  `;
}

function renderColorOptions(activeColor = colors[0], target = 'memo') {
  const box = target === 'task' ? $('taskColorOptions') : $('colorOptions');
  if (!box) return;
  box.innerHTML = colors.map((color) => `<div class="color-option ${color === activeColor ? 'selected' : ''}" data-color="${color}" data-target="${target}" style="background-color:${color}"></div>`).join('');
}

let memoDeliveryAttentionTimer = null;

function remindSelectDeliverable() {
  const panel = $('memoDeliveryPanel');
  const selectEl = $('memoActualDeliverable');
  const customBtn = $('customDeliveryBtn');
  const customMenu = $('customDeliveryMenu');
  const alertTip = $('memoDeliveryAlertTip');
  const saveBtn = $('saveMemo');

  if (alertTip) {
    alertTip.hidden = false;
  }
  if (panel) {
    clearTimeout(memoDeliveryAttentionTimer);
    panel.classList.remove('is-attention');
    void panel.offsetWidth;
    panel.classList.add('is-attention');
    panel.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
  }
  if (saveBtn && !state.memoSaveBusy) {
    saveBtn.classList.remove('is-interlock-alert');
    void saveBtn.offsetWidth;
    saveBtn.classList.add('is-interlocked', 'is-interlock-alert');
    saveBtn.innerHTML = '<i class="fas fa-hand-point-up"></i> 请先选上方【成果交付】';
  }
  if (selectEl && !selectEl.disabled) {
    selectEl.setAttribute('aria-invalid', 'true');
  }
  if (customBtn && !customBtn.disabled) {
    renderCustomDeliveryOptions();
    setTimeout(() => {
      if (customMenu) {
        closeAllCustomDropdowns();
        customMenu.hidden = false;
        customBtn.classList.add('active');
        customBtn.setAttribute('aria-expanded', 'true');
      }
      customBtn.focus({ preventScroll: true });
    }, 20);
  }
}

function syncMemoCompletedState() {
  const checkbox = $('memoCompleted');
  const label = checkbox?.closest('.memo-toggle-chip, .memo-title-completed');
  const selectEl = $('memoActualDeliverable');
  const panel = $('memoDeliveryPanel');
  const alertTip = $('memoDeliveryAlertTip');
  const saveBtn = $('saveMemo');
  const actualVal = String(selectEl?.value || '').trim();
  const isRoutine = isRoutineDeliverableChoice(actualVal);
  const canEdit = !selectEl?.disabled;

  if (panel) {
    panel.classList.toggle('has-value', Boolean(actualVal));
    if (actualVal || !canEdit) {
      clearTimeout(memoDeliveryAttentionTimer);
      panel.classList.remove('is-attention');
      selectEl?.removeAttribute('aria-invalid');
      if (alertTip) alertTip.hidden = true;
    }
  }
  renderCustomDeliveryOptions();

  if (saveBtn && !state.memoSaveBusy) {
    saveBtn.disabled = false;
    if (actualVal || !canEdit) {
      saveBtn.classList.remove('is-interlocked', 'is-interlock-alert');
      saveBtn.title = '保存备忘录';
      saveBtn.innerHTML = '<i class="fas fa-check"></i> 保存备忘录';
    } else {
      saveBtn.classList.add('is-interlocked');
      saveBtn.title = '未选择成果交付方式，请先在上方【成果交付】下拉框选择后再保存';
      if (!saveBtn.classList.contains('is-interlock-alert')) {
        saveBtn.innerHTML = '<i class="fas fa-lock"></i> 请先选成果交付后保存';
      }
    }
  }

  if (label && checkbox) {
    label.classList.toggle('is-completed', Boolean(checkbox.checked));
    const textSpan = label.querySelector('span');
    if (textSpan) {
      if (actualVal && !isRoutine && !canManageWorkspace()) {
        textSpan.innerHTML = `<i class="fas fa-paper-plane"></i> ${checkbox.checked ? '已提交待审' : '提交审核'}`;
      } else {
        textSpan.innerHTML = '<i class="fas fa-check-circle"></i> 已完成';
      }
    }
  }
}

function updateMemoDeliveryModalUI(memo = null, canEdit = true) {
  const selectEl = $('memoActualDeliverable');
  const statusBadge = $('memoDeliveryStatusBadge');
  const reviewRow = $('memoDeliveryReviewRow');
  const reviewCommentEl = $('memoDeliveryReviewComment');
  const reviewActions = $('memoDeliveryReviewActions');
  const panel = $('memoDeliveryPanel');
  const alertTip = $('memoDeliveryAlertTip');
  const saveBtn = $('saveMemo');

  let rememberedVal = String(memo?.actualDeliverable || '').trim();
  if (!rememberedVal && memo?.id) {
    try {
      rememberedVal = String(localStorage.getItem(`calendarMemoDeliverable_${memo.id}`) || '').trim();
    } catch (_) {}
  }
  const val = rememberedVal;
  clearTimeout(memoDeliveryAttentionTimer);
  if (alertTip) alertTip.hidden = true;
  if (saveBtn) saveBtn.classList.remove('is-interlock-alert');
  if (selectEl) {
    selectEl.removeAttribute('aria-invalid');
    selectEl.querySelectorAll('option[data-custom="true"]').forEach((opt) => opt.remove());
    if (val && !Array.from(selectEl.options).some((opt) => opt.value === val)) {
      const customOpt = document.createElement('option');
      customOpt.value = val;
      customOpt.dataset.custom = 'true';
      customOpt.textContent = `📦 ${val}`;
      selectEl.appendChild(customOpt);
    }
    selectEl.value = val;
    selectEl.disabled = !canEdit;
  }

  if (panel) {
    panel.classList.toggle('has-value', Boolean(val));
    panel.classList.remove('is-attention');
  }
  renderCustomDeliveryOptions();

  const dStatus = memoDeliveryStatus(memo);
  if (statusBadge) {
    if (dStatus === 'submitted') {
      statusBadge.hidden = false;
      statusBadge.className = 'memo-delivery-status-badge status-submitted';
      statusBadge.textContent = '📦 待管理员确认';
    } else if (dStatus === 'confirmed') {
      statusBadge.hidden = false;
      statusBadge.className = 'memo-delivery-status-badge status-confirmed';
      statusBadge.textContent = '✓ 已确认归档';
    } else if (dStatus === 'returned') {
      statusBadge.hidden = false;
      statusBadge.className = 'memo-delivery-status-badge status-returned';
      statusBadge.textContent = '↩ 已退回修改';
    } else {
      statusBadge.hidden = true;
      statusBadge.textContent = '';
    }
  }

  const canAdminVerify = Boolean(memo?.id && canManageWorkspace() && (dStatus === 'submitted' || hasMemoActualDeliverable(memo)));
  if (reviewActions) {
    reviewActions.hidden = !canAdminVerify;
  }

  const hasReviewComment = Boolean(String(memo?.reviewComment || '').trim());
  if (reviewRow) {
    if (hasReviewComment) {
      reviewRow.hidden = false;
      if (reviewCommentEl) {
        reviewCommentEl.innerHTML = `<i class="fas fa-comment-dots"></i> <strong>退回/验收意见：</strong>${escapeHtml(memo.reviewComment)}`;
      }
    } else {
      reviewRow.hidden = true;
    }
  }
}

async function openMemoModal(memoId = null, date = new Date(), draft = {}) {
  if (state.memoSaveBusy) return;
  const navigationVersion = editorNavigationVersion;
  const openingView = state.activeView;
  finishEditorDraft('memo');
  hideMemoHoverTooltip();
  setOperationFeedback('memoSaveFeedback', '');
  state.selectedMemoId = memoId;
  const requestVersion = ++state.memoDetailRequestVersion;
  const dateValue = date instanceof Date ? dateKey(date) : String(date);
  const draftTitle = String(draft.title || '').trim();
  let memo = memoId ? findKnownMemoById(memoId) : null;
  let detailUnavailable = false;

  // 若本地缓存中已包含完整内容，则无需再次发起网络请求
  const hasFullContent = memo && Object.prototype.hasOwnProperty.call(memo, 'content') && memo.content !== undefined;
  let hasStoredDraft = false;
  try { hasStoredDraft = Boolean(memoId && localStorage.getItem(`${editorDraftPrefix}:${state.user.id}:memo:edit:${memoId}`)); } catch (_) {}

  if (memoId && (!hasFullContent || hasStoredDraft)) {
    try {
      const data = await request(`/memos/${memoId}`);
      if (requestVersion !== state.memoDetailRequestVersion || String(state.selectedMemoId) !== String(memoId)) return;
      if (data?.memo) {
        memo = data.memo;
        // 缓存到本地，加速下次秒开，且不把跨月事项污染进当月 state.memos
        const idx = state.memos.findIndex((item) => String(item.id) === String(memoId));
        if (idx !== -1) {
          state.memos[idx] = { ...state.memos[idx], ...data.memo };
        } else if (memoInVisibleMonths(data.memo)) {
          state.memos.push(data.memo);
        }
        patchKnownMemoFields(memoId, data.memo);
      } else { throw new Error('服务器未返回完整正文'); }
    } catch (error) {
      if (requestVersion !== state.memoDetailRequestVersion || String(state.selectedMemoId) !== String(memoId)) return;
      console.warn(`读取任务详情失败，使用本地缓存显示: ${error.message}`);
      // 容错降级：如果本地已有该任务基本信息，绝不阻断用户打开弹窗！
      if (memo) {
        detailUnavailable = true;
        memo = { ...memo, content: memo.content || memo.contentPreview || '' };
      } else {
        showGlobalToast(`读取任务详情失败：${error.message}`, 'error');
        return;
      }
    }
  }

  if (requestVersion !== state.memoDetailRequestVersion || String(state.selectedMemoId) !== String(memoId)
      || openingView !== state.activeView || navigationVersion !== editorNavigationVersion) return;
  state.detailDraftFromQuickAdd = Boolean(!memo && draft.fromQuickAdd);

  // 权限控制：管理员可编辑所有事项；任务所有者可编辑未顺延事项，其他成员为只读查看
  const canEdit = (!memo || canManageWorkspace() || (Number(memo.ownerId) === Number(state.user?.id) && !memo?.rolloverToId))
    && !detailUnavailable;

  // 动态更新模态窗标题与只读状态及审阅/点赞印章
  const modalTitle = $('memoModal')?.querySelector('.modal-title');
  if (modalTitle) {
    const isReviewed = Boolean(memo?.isReviewed || (memo && getMemoReactions(memo.id).isRead));
    const isLiked = Boolean(memo?.isLiked || (memo && getMemoReactions(memo.id).isLiked));
    const stampsHtml = (isReviewed ? '<span class="task-stamp read" style="font-size:0.75rem;padding:2px 8px;margin-left:8px;vertical-align:middle;"><i class="fas fa-check-double"></i> 已阅</span>' : '') +
                       (isLiked ? '<span class="task-stamp like" style="font-size:0.75rem;padding:2px 8px;margin-left:5px;vertical-align:middle;"><i class="fas fa-thumbs-up"></i> +1</span>' : '');
    if (!canEdit) {
      modalTitle.innerHTML = `<i class="fas fa-eye"></i> 查看备忘录${memo?.ownerName ? `（所属：${escapeHtml(memo.ownerName)}）` : ''}${stampsHtml}`;
    } else {
      modalTitle.innerHTML = (memo
        ? `<i class="fas fa-edit"></i> 编辑备忘录${memo?.ownerName && Number(memo.ownerId) !== Number(state.user?.id) ? `（所属：${escapeHtml(memo.ownerName)}）` : ''}`
        : '<i class="fas fa-plus-circle"></i> 添加详细备忘录') + stampsHtml;
    }
  }

  const titleInput = $('memoTitle');
  const dateInput = $('memoDate');
  const contentInput = $('memoContent');
  const completedCheckbox = $('memoCompleted');
  const saveBtn = $('saveMemo');
  const deleteBtn = $('deleteMemo');

  if (titleInput) {
    titleInput.value = memo?.title || draftTitle;
    titleInput.readOnly = !canEdit;
  }
  if (dateInput) {
    dateInput.value = memo?.date || dateValue;
    dateInput.readOnly = true;
    dateInput.dataset.canEdit = canEdit ? 'true' : 'false';
  }
  hideMemoCalendarPopup();

  // 智能预设默认截止时间
  {
    let dtVal;
    if (memo?.dueTime) {
      dtVal = toLocalDateTimeInput(memo.dueTime);
    } else {
      const todayStr = dateKey(new Date());
      const nowHour = new Date().getHours();
      const defaultTime = (dateValue === todayStr && nowHour >= 18) ? '23:59' : '18:00';
      dtVal = `${dateValue}T${defaultTime}`;
    }
    setMemoDuePickerValue(dtVal);
    const displayInput = $('memoDueTimeDisplay');
    const duePicker = $('memoDueWrap');
    if (displayInput) displayInput.readOnly = true; // always readonly; picker is the UI
    if (duePicker) duePicker.dataset.canEdit = canEdit ? 'true' : 'false';
    hideMemoCalendarDuePopup();
  }

  if (contentInput) {
    contentInput.value = memo?.content ?? memo?.contentPreview ?? '';
    contentInput.readOnly = !canEdit;
  }
  updateMemoDeliveryModalUI(memo, canEdit);
  if (completedCheckbox) {
    const dStatus = memoDeliveryStatus(memo);
    completedCheckbox.checked = Boolean(memo ? (memo.completed || (!canManageWorkspace() && dStatus === 'submitted')) : false);
    completedCheckbox.disabled = !canEdit;
  }
  const weeklyPlanCheckbox = $('memoWeeklyPlan');
  if (weeklyPlanCheckbox) {
    weeklyPlanCheckbox.checked = memo ? (memo.planKind === 'plan') : (state.activeView === 'weeklyPlan');
    weeklyPlanCheckbox.disabled = !canEdit;
  }
  syncMemoCompletedState();

  if (saveBtn) saveBtn.style.display = canEdit ? 'inline-flex' : 'none';
  const canDelete = Boolean(memo && (canEdit || canManageWorkspace() || Number(memo?.ownerId) === Number(state.user?.id)));
  if (deleteBtn) deleteBtn.style.display = canDelete ? 'inline-flex' : 'none';

  state.selectedMemoColor = (memo?.color && colors.includes(memo.color))
    ? memo.color
    : randomMemoColor(latestMemoColor());
  renderColorOptions(state.selectedMemoColor, 'memo');
  switchMemoContentTab('edit');
  document.querySelectorAll('.quick-due-chip').forEach(c => {
    c.classList.remove('active');
    c.style.pointerEvents = canEdit ? 'auto' : 'none';
  });
  updateMarkdownPreview();
  if (detailUnavailable) setOperationFeedback('memoSaveFeedback', '正文读取失败，当前仅显示摘要。请重新打开事项后再编辑，避免覆盖完整内容。', 'error');
  if (canEdit) {
    const ownerId = memo?.ownerId || (state.selectedUserId !== 'all' ? state.selectedUserId : state.user.id);
    startEditorDraft('memo', memo ? `edit:${memo.id}` : `new:${ownerId}`, ownerId,
      readMemoEditorValues, applyMemoEditorValues, Boolean(memo));
    if (memo) editorDraftSessions.memo.serverSource = memoEditorServerSource(memo);
  }
  // 打开事项弹窗时，若当前存在针对该事项的顶部未读提醒，自动标为已读并更新/隐藏顶部消息
  if (memoId && Array.isArray(state.engineerNotifications) && state.engineerNotifications.length) {
    const numMemoId = Number(memoId);
    const matchingNotices = state.engineerNotifications.filter((n) => Number(n.memoId) === numMemoId);
    if (matchingNotices.length) {
      markNotificationsRead(matchingNotices).then(() => {
        state.engineerNotifications = (state.engineerNotifications || []).filter((n) => Number(n.memoId) !== numMemoId);
        if (state.engineerNotifications.length) {
          showEngineerUrgeBanner(state.engineerNotifications);
        } else {
          dismissEngineerUrgeBanner();
        }
        updateReminderBadge();
      }).catch(() => {});
    }
  }
  showDialog('memoModal', canEdit ? 'memoTitle' : null);
}

function closeMemoModal() {
  if (state.memoSaveBusy) return;
  closeAllCustomDropdowns();
  hideMemoCalendarPopup();
  hideMemoCalendarDuePopup();
  state.memoDetailRequestVersion += 1;
  const memoId = state.selectedMemoId;
  hideDialog('memoModal');
  state.selectedMemoId = null;
  state.detailDraftFromQuickAdd = false;
  switchMemoContentTab('edit');
  if (state.activeView === 'dashboard' && state.dashboardReturnScrollY !== null) {
    const scrollY = state.dashboardReturnScrollY;
    state.dashboardReturnScrollY = null;
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: scrollY, behavior: 'instant' });
      if ($('dashboardTaskModal')?.classList.contains('active')) {
        const target = $(`dashboardTaskMemo${memoId}`) || $('dashboardTaskList').querySelector('.dashboard-task-row') || $('closeDashboardTaskModal');
        target.focus({ preventScroll: true });
      }
    });
  }
}

let memoPickerState = {
  currentYear: new Date().getFullYear(),
  currentMonth: new Date().getMonth() + 1
};

function hideMemoCalendarPopup() {
  const popup = $('memoCalendarPopup');
  if (popup) popup.hidden = true;
}

function showMemoCalendarPopup() {
  const dateInput = $('memoDate');
  if (!dateInput || dateInput.dataset.canEdit === 'false') return;
  const popup = $('memoCalendarPopup');
  if (!popup) return;

  const val = dateInput.value;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(val || '');
  if (match) {
    memoPickerState.currentYear = Number(match[1]);
    memoPickerState.currentMonth = Number(match[2]);
  } else {
    const now = new Date();
    memoPickerState.currentYear = now.getFullYear();
    memoPickerState.currentMonth = now.getMonth() + 1;
  }

  renderMemoCalendarPopup();
  popup.hidden = false;
}

function renderMemoCalendarPopup() {
  const popup = $('memoCalendarPopup');
  if (!popup) return;

  const { currentYear, currentMonth } = memoPickerState;
  const label = $('mcpMonthLabel');
  if (label) label.textContent = `${currentYear}年 ${currentMonth}月`;

  const grid = $('mcpGrid');
  if (!grid) return;

  const selectedDateStr = $('memoDate')?.value || '';
  const todayStr = dateKey(new Date());

  const firstDayOfMonth = new Date(currentYear, currentMonth - 1, 1);
  let startDayOfWeek = firstDayOfMonth.getDay();
  if (startDayOfWeek === 0) startDayOfWeek = 7;

  const daysInMonth = new Date(currentYear, currentMonth, 0).getDate();
  const prevMonthDays = new Date(currentYear, currentMonth - 1, 0).getDate();

  let html = '';

  for (let i = startDayOfWeek - 1; i > 0; i--) {
    const dayNum = prevMonthDays - i + 1;
    const prevMonth = currentMonth === 1 ? 12 : currentMonth - 1;
    const prevYear = currentMonth === 1 ? currentYear - 1 : currentYear;
    const dStr = `${prevYear}-${pad(prevMonth)}-${pad(dayNum)}`;
    html += `<button type="button" class="mcp-day mcp-other-month" data-date="${dStr}">${dayNum}</button>`;
  }

  for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
    const dStr = `${currentYear}-${pad(currentMonth)}-${pad(dayNum)}`;
    const isToday = dStr === todayStr;
    const isSelected = dStr === selectedDateStr;
    let cls = 'mcp-day';
    if (isSelected) cls += ' mcp-selected';
    else if (isToday) cls += ' mcp-today';
    html += `<button type="button" class="${cls}" data-date="${dStr}">${dayNum}</button>`;
  }

  const totalRendered = (startDayOfWeek - 1) + daysInMonth;
  const remainder = totalRendered % 7;
  const daysToAdd = remainder === 0 ? 0 : 7 - remainder;
  for (let dayNum = 1; dayNum <= daysToAdd; dayNum++) {
    const nextMonth = currentMonth === 12 ? 1 : currentMonth + 1;
    const nextYear = currentMonth === 12 ? currentYear + 1 : currentYear;
    const dStr = `${nextYear}-${pad(nextMonth)}-${pad(dayNum)}`;
    html += `<button type="button" class="mcp-day mcp-other-month" data-date="${dStr}">${dayNum}</button>`;
  }

  grid.innerHTML = html;
}

function selectMemoPickerDate(dateStr) {
  const dateInput = $('memoDate');
  if (dateInput) {
    dateInput.value = dateStr;
    dateInput.dispatchEvent(new Event('input', { bubbles: true }));
    dateInput.dispatchEvent(new Event('change', { bubbles: true }));
  }

  const dueInput = $('memoDueTime');
  if (dueInput && dueInput.value) {
    const [dueDatePart, dueTimePart] = dueInput.value.split('T');
    // 只有当截止日期早于新开始日期时，才自动顺延校正截止日期至开始日期当天
    if (dueDatePart && dueDatePart < dateStr) {
      setMemoDuePickerValue(`${dateStr}T${dueTimePart || '18:00'}`);
    }
  } else if (dueInput && !dueInput.value) {
    setMemoDuePickerValue(`${dateStr}T18:00`);
  }

  hideMemoCalendarPopup();
}

function initMemoDatePicker() {
  const wrap = $('memoDateWrap');
  const dateInput = $('memoDate');
  if (!wrap || !dateInput) return;
  if (wrap.dataset.bound === 'true') return;
  wrap.dataset.bound = 'true';

  wrap.addEventListener('click', (e) => {
    if (e.target.closest('#memoCalendarPopup')) return;
    const popup = $('memoCalendarPopup');
    if (popup && !popup.hidden) {
      hideMemoCalendarPopup();
    } else {
      showMemoCalendarPopup();
    }
  });

  $('mcpPrevMonth')?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (memoPickerState.currentMonth === 1) {
      memoPickerState.currentYear -= 1;
      memoPickerState.currentMonth = 12;
    } else {
      memoPickerState.currentMonth -= 1;
    }
    renderMemoCalendarPopup();
  });

  $('mcpNextMonth')?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (memoPickerState.currentMonth === 12) {
      memoPickerState.currentYear += 1;
      memoPickerState.currentMonth = 1;
    } else {
      memoPickerState.currentMonth += 1;
    }
    renderMemoCalendarPopup();
  });

  $('mcpTodayBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const todayStr = dateKey(new Date());
    selectMemoPickerDate(todayStr);
  });

  $('mcpCloseBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    hideMemoCalendarPopup();
  });

  $('mcpGrid')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.mcp-day[data-date]');
    if (btn) {
      e.stopPropagation();
      selectMemoPickerDate(btn.dataset.date);
    }
  });

  document.addEventListener('click', (e) => {
    const popup = $('memoCalendarPopup');
    if (popup && !popup.hidden && !wrap.contains(e.target)) {
      hideMemoCalendarPopup();
    }
  });
}

/* ── 截止时间 自定义选择器 ─────────────────────────── */
let memoDuePickerState = {
  currentYear: new Date().getFullYear(),
  currentMonth: new Date().getMonth() + 1,
  selectedDate: ''
};

function setMemoDuePickerValue(datetimeLocalStr) {
  const hidden = $('memoDueTime');
  const display = $('memoDueTimeDisplay');
  if (!datetimeLocalStr) {
    if (hidden) hidden.value = '';
    if (display) display.value = '';
    memoDuePickerState.selectedDate = '';
    persistEditorDraft('memo');
    return;
  }
  if (hidden) hidden.value = datetimeLocalStr;
  const [datePart, timePart] = datetimeLocalStr.split('T');
  memoDuePickerState.selectedDate = datePart || '';
  const [hh, mm] = (timePart || '18:00').split(':');
  const hourEl = $('mdpHour');
  const minEl = $('mdpMinute');
  if (hourEl) hourEl.value = parseInt(hh, 10);
  if (minEl) minEl.value = parseInt(mm, 10);
  if (display && datePart) {
    display.value = `${datePart} ${pad(parseInt(hh,10))}:${pad(parseInt(mm,10))}`;
  }
  persistEditorDraft('memo');
}

function hideMemoCalendarDuePopup() {
  const popup = $('memoDuePopup');
  if (popup) popup.hidden = true;
}

function showMemoDuePickerPopup() {
  const wrap = $('memoDueWrap');
  if (wrap && wrap.dataset.canEdit === 'false') return;
  const popup = $('memoDuePopup');
  if (!popup) return;
  const selDate = memoDuePickerState.selectedDate;
  const match = /^(\d{4})-(\d{2})/.exec(selDate || '');
  if (match) {
    memoDuePickerState.currentYear = Number(match[1]);
    memoDuePickerState.currentMonth = Number(match[2]);
  } else {
    const now = new Date();
    memoDuePickerState.currentYear = now.getFullYear();
    memoDuePickerState.currentMonth = now.getMonth() + 1;
  }
  renderMemoDueCalendar();
  popup.hidden = false;
}

function renderMemoDueCalendar() {
  const popup = $('memoDuePopup');
  if (!popup) return;
  const { currentYear, currentMonth, selectedDate } = memoDuePickerState;
  const label = $('mdpMonthLabel');
  if (label) label.textContent = `${currentYear}年 ${currentMonth}月`;
  const grid = $('mdpGrid');
  if (!grid) return;
  const todayStr = dateKey(new Date());
  const firstDayOfMonth = new Date(currentYear, currentMonth - 1, 1);
  let startDayOfWeek = firstDayOfMonth.getDay();
  if (startDayOfWeek === 0) startDayOfWeek = 7;
  const daysInMonth = new Date(currentYear, currentMonth, 0).getDate();
  const prevMonthDays = new Date(currentYear, currentMonth - 1, 0).getDate();
  let html = '';
  for (let i = startDayOfWeek - 1; i > 0; i--) {
    const dayNum = prevMonthDays - i + 1;
    const pMon = currentMonth === 1 ? 12 : currentMonth - 1;
    const pYr = currentMonth === 1 ? currentYear - 1 : currentYear;
    html += `<button type="button" class="mcp-day mcp-other-month" data-date="${pYr}-${pad(pMon)}-${pad(dayNum)}">${dayNum}</button>`;
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const dStr = `${currentYear}-${pad(currentMonth)}-${pad(d)}`;
    let cls = 'mcp-day';
    if (dStr === selectedDate) cls += ' mcp-selected';
    else if (dStr === todayStr) cls += ' mcp-today';
    html += `<button type="button" class="${cls}" data-date="${dStr}">${d}</button>`;
  }
  const totalRendered = (startDayOfWeek - 1) + daysInMonth;
  const remainder = totalRendered % 7;
  const daysToAdd = remainder === 0 ? 0 : 7 - remainder;
  for (let d = 1; d <= daysToAdd; d++) {
    const nMon = currentMonth === 12 ? 1 : currentMonth + 1;
    const nYr = currentMonth === 12 ? currentYear + 1 : currentYear;
    html += `<button type="button" class="mcp-day mcp-other-month" data-date="${nYr}-${pad(nMon)}-${pad(d)}">${d}</button>`;
  }
  grid.innerHTML = html;
}

function commitMemoDuePicker() {
  const hourEl = $('mdpHour');
  const minEl = $('mdpMinute');
  const selDate = memoDuePickerState.selectedDate;
  if (!selDate) return;
  const parsedHh = parseInt(hourEl?.value ?? '18', 10);
  const parsedMm = parseInt(minEl?.value ?? '0', 10);
  const hh = Math.max(0, Math.min(23, Number.isNaN(parsedHh) ? 18 : parsedHh));
  const mm = Math.max(0, Math.min(59, Number.isNaN(parsedMm) ? 0 : parsedMm));
  setMemoDuePickerValue(`${selDate}T${pad(hh)}:${pad(mm)}`);
}

function initMemoDuePicker() {
  const wrap = $('memoDueWrap');
  if (!wrap) return;
  if (wrap.dataset.bound === 'true') return;
  wrap.dataset.bound = 'true';

  const displayInput = $('memoDueTimeDisplay');
  if (displayInput) {
    displayInput.addEventListener('click', (e) => {
      e.stopPropagation();
      const popup = $('memoDuePopup');
      if (popup && !popup.hidden) {
        commitMemoDuePicker();
        hideMemoCalendarDuePopup();
      } else {
        showMemoDuePickerPopup();
      }
    });
  }
  const iconEl = $('memoDueIcon');
  if (iconEl) {
    iconEl.addEventListener('click', (e) => {
      e.stopPropagation();
      const popup = $('memoDuePopup');
      if (popup && !popup.hidden) {
        commitMemoDuePicker();
        hideMemoCalendarDuePopup();
      } else {
        showMemoDuePickerPopup();
      }
    });
  }

  $('mdpPrevMonth')?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (memoDuePickerState.currentMonth === 1) { memoDuePickerState.currentYear -= 1; memoDuePickerState.currentMonth = 12; }
    else { memoDuePickerState.currentMonth -= 1; }
    renderMemoDueCalendar();
  });

  $('mdpNextMonth')?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (memoDuePickerState.currentMonth === 12) { memoDuePickerState.currentYear += 1; memoDuePickerState.currentMonth = 1; }
    else { memoDuePickerState.currentMonth += 1; }
    renderMemoDueCalendar();
  });

  $('mdpTodayBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    memoDuePickerState.selectedDate = dateKey(new Date());
    commitMemoDuePicker();
    renderMemoDueCalendar();
  });

  $('mdpGrid')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.mcp-day[data-date]');
    if (!btn) return;
    e.stopPropagation();
    memoDuePickerState.selectedDate = btn.dataset.date;
    commitMemoDuePicker();
    renderMemoDueCalendar();
  });

  $('mdpCloseBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    commitMemoDuePicker();
    hideMemoCalendarDuePopup();
  });

  [$('mdpHour'), $('mdpMinute')].forEach(el => {
    if (!el) return;
    el.addEventListener('input', () => { if (memoDuePickerState.selectedDate) commitMemoDuePicker(); });
    el.addEventListener('click', (e) => e.stopPropagation());
  });

  document.addEventListener('click', (e) => {
    const popup = $('memoDuePopup');
    if (popup && !popup.hidden && !wrap.contains(e.target)) {
      commitMemoDuePicker();
      hideMemoCalendarDuePopup();
    }
  });
}

function showGlobalToast(message, type = 'success') {
  let container = $('globalToastContainer');
  if (!container) {
    container = document.createElement('div');
    container.id = 'globalToastContainer';
    container.className = 'global-toast-container';
    document.body.appendChild(container);
  }
  const toast = document.createElement('div');
  toast.className = `global-toast-item ${type}`;
  const icon = type === 'success' ? 'fa-check-circle' : (type === 'error' ? 'fa-exclamation-circle' : 'fa-info-circle');
  toast.innerHTML = `<i class="fas ${icon}"></i> <span>${escapeHtml(message)}</span>`;
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('fade-out');
    setTimeout(() => toast.remove(), 260);
  }, 2500);
}

function hideMemoHoverTooltip() {
  const tooltip = $('memoHoverTooltip');
  if (tooltip) {
    tooltip.classList.remove('visible');
    tooltip.style.pointerEvents = 'none';
    tooltip.style.visibility = 'hidden';
    tooltip.style.left = '-9999px';
    tooltip.style.top = '-9999px';
  }
}

async function carryOverSingleMemoToNextDay(memoId, triggerBtn = null) {
  const memo = findKnownMemoById(memoId);
  if (!memo) {
    showGlobalToast('未找到该事项信息', 'error');
    return;
  }
  const isCompleted = Boolean(memo.completed || memo.status === 'completed');
  if (isCompleted) {
    showGlobalToast('该事项已完成，无需结转', 'info');
    return;
  }

  const curDate = new Date((memo.date || dateKey(new Date())) + 'T00:00:00');
  const nextDate = new Date(curDate);
  nextDate.setDate(curDate.getDate() + 1);
  const nextKey = dateKey(nextDate);

  let originalBtnHtml = '';
  if (triggerBtn) {
    originalBtnHtml = triggerBtn.innerHTML;
    triggerBtn.disabled = true;
    triggerBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 转结中...';
  }

  try {
    const result = await request(`/memos/${memo.id}/rollover`, {
      method: 'POST',
      body: JSON.stringify({ targetDate: nextKey, dueTime: rolloverDueTime(memo, nextKey), reason: '次日结转' })
    });
    syncMemosLocally([result.original, result.memo]);
    await loadReminders();

    if (triggerBtn) {
      triggerBtn.classList.add('success');
      triggerBtn.innerHTML = '<i class="fas fa-check"></i> 已转到下一天';
    }

    hideMemoHoverTooltip();

    await loadMemos({ force: true });
    if (state.dailyDetailDate) {
      loadDailyDetailMemos(state.dailyDetailDate);
    }
    showGlobalToast(`✔ 成功将【${memo.title}】转至 ${nextKey} 日历！`, 'success');
  } catch (err) {
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.innerHTML = originalBtnHtml;
    }
    showGlobalToast(`转结失败：${err.message || '网络异常'}`, 'error');
  }
}

async function handleAdminDeliveryReview(memoId, action) {
  if (!canManageWorkspace() || !memoId) return false;
  const memo = findKnownMemoById(memoId);
  let reviewComment = '';
  if (action === 'return-delivery') {
    const input = window.prompt('请输入退回修改原因或要求（将通知负责人修改后重新提交）：', memo?.reviewComment || '请补充完善实际成果编号/文档后重新提交');
    if (input === null) return false;
    reviewComment = String(input).trim() || '请补充完善实际成果后重新提交';
  } else if (action === 'confirm-delivery') {
    reviewComment = memo?.reviewComment || '';
  }
  const res = await request(`/memos/${memoId}/react`, {
    method: 'POST',
    body: JSON.stringify({ action, reviewComment })
  });
  if (res && res.ok) {
    if (res.memo) {
      syncMemosLocally(res.memo);
    } else {
      await loadMemos({ force: true });
    }
    setMemoReactions(memoId, { isRead: res.isReviewed, isLiked: res.isLiked });

    // 成果确认或退回后，前端立即移除该事项在顶部消息条的通知并隐藏气泡
    const numMemoId = Number(memoId);
    state.engineerNotifications = (state.engineerNotifications || []).filter(
      (n) => Number(n.memoId) !== numMemoId
    );
    if (state.engineerNotifications.length) {
      showEngineerUrgeBanner(state.engineerNotifications);
    } else {
      dismissEngineerUrgeBanner();
    }
    updateReminderBadge();
    void checkEngineerNotifications();

    showGlobalToast(action === 'confirm-delivery' ? '✓ 成果已确认归档，任务正式计入完成！' : '↩ 已退回修改并通知任务负责人', 'success');
    return true;
  }
  return false;
}

function updateMemoCellStamps(memoId, isReviewed, isLiked) {
  const cellBtns = document.querySelectorAll(`.day-memo-item[data-memo-id="${memoId}"]`);
  cellBtns.forEach((cellBtn) => {
    cellBtn.querySelectorAll('.memo-cell-stamp').forEach((s) => s.remove());
    const ownerPill = cellBtn.querySelector('.memo-owner-pill');
    const stampHtml =
      (isReviewed ? '<i class="fas fa-check-double memo-cell-stamp read" title="管理员已阅" style="color:#10b981;font-size:10px;margin-left:3px;"></i>' : '') +
      (isLiked ? '<i class="fas fa-thumbs-up memo-cell-stamp like" title="管理员点赞" style="color:#f59e0b;font-size:10px;margin-left:3px;"></i>' : '');
    if (stampHtml) {
      const wrapper = document.createElement('span');
      wrapper.innerHTML = stampHtml;
      while (wrapper.firstChild) {
        if (ownerPill) {
          cellBtn.insertBefore(wrapper.firstChild, ownerPill);
        } else {
          cellBtn.appendChild(wrapper.firstChild);
        }
      }
    }
  });
}

function initMemoHoverTooltip() {
  let tooltip = $('memoHoverTooltip');
  if (!tooltip) {
    tooltip = document.createElement('div');
    tooltip.id = 'memoHoverTooltip';
    tooltip.className = 'memo-hover-tooltip';
    document.body.appendChild(tooltip);
  }

  const calendar = $('multiMonthCalendar');
  if (!calendar || calendar.dataset.tooltipBound === 'true') return;
  calendar.dataset.tooltipBound = 'true';

  let currentTarget = null;
  let hideTimer = null;

  function cancelHide() {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  }

  function scheduleHide() {
    cancelHide();
    hideTimer = setTimeout(() => {
      currentTarget = null;
      hideMemoHoverTooltip();
    }, 180);
  }

  function showTooltip(memoItem) {
    cancelHide();
    currentTarget = memoItem;
    const memoId = memoItem.dataset.memoId;
    const memo = findKnownMemoById(memoId);
    if (!memo) return;

    tooltip.dataset.memoId = String(memo.id);

    const isAdmin = canManageWorkspace();
    const isCompleted = Boolean(memo.completed || memo.status === 'completed');
    const dStatus = memoDeliveryStatus(memo);
    const hasActual = hasMemoActualDeliverable(memo);
    const hasReviewComment = Boolean(String(memo.reviewComment || '').trim());
    const accentColor = memo.color || '#3b82f6';
    const dotColor = isCompleted
      ? '#10b981'
      : (dStatus === 'submitted' ? '#d97706' : (dStatus === 'returned' ? '#ef4444' : accentColor));
    const deadline = memoDeadlineDate(memo);
    const timeText = deadline
      ? `${deadline.getFullYear()}/${deadline.getMonth() + 1}/${deadline.getDate()} ${pad(deadline.getHours())}:${pad(deadline.getMinutes())}`
      : (memo.date || '无时间');

    const isReviewed = Boolean(memo.isReviewed || getMemoReactions(memo.id).isRead);
    const isLiked = Boolean(memo.isLiked || getMemoReactions(memo.id).isLiked);
    const stampsHtml = (isReviewed ? '<span class="mht-stamp read" title="管理员已审阅"><i class="fas fa-check-double"></i> 已阅</span>' : '') +
                       (isLiked ? '<span class="mht-stamp like" title="管理员点赞"><i class="fas fa-thumbs-up"></i> +1</span>' : '');

    const ownerHtml = (isAdmin && memo.ownerName)
      ? `<span class="mht-owner-tag" title="${escapeHtml(memo.ownerName)}"><i class="fas fa-user"></i><span class="mht-owner-name">${escapeHtml(memo.ownerName)}</span></span>`
      : '';
    const kindHtml = `<span class="mht-kind-tag ${memo.planKind === 'plan' ? 'is-plan' : 'is-memo'}">${memo.planKind === 'plan' ? '周计划' : '日历备忘'}</span>`;

    let badgeClass = isCompleted ? 'completed' : 'pending';
    let badgeText = isCompleted ? '✓ 已完成' : '● 进行中';
    if (dStatus === 'submitted') {
      badgeClass = 'submitted';
      badgeText = '📦 已提交·待确认';
    } else if (dStatus === 'returned') {
      badgeClass = 'returned';
      badgeText = '↩ 退回修改';
    } else if (dStatus === 'confirmed') {
      badgeClass = 'completed';
      badgeText = '✓ 成果已确认';
    }

    const deliveryBoxHtml = (hasActual || hasReviewComment) ? `
      <div class="mht-delivery-box" style="cursor:pointer;" title="点击打开详情选择或查看成果交付">
        ${hasActual ? `
        <div class="mht-delivery-row">
          <span class="mht-delivery-k">📦 成果交付</span>
          <span class="mht-delivery-v is-filled">${escapeHtml(memo.actualDeliverable)}</span>
        </div>` : ''}
        ${hasReviewComment ? `<div class="mht-delivery-row is-comment"><span class="mht-delivery-k">💬 验收意见</span><span class="mht-delivery-v">${escapeHtml(memo.reviewComment)}</span></div>` : ''}
      </div>
    ` : '';

    const adminReactHtml = isAdmin ? `
      <div class="mht-react-bar">
        <button class="mht-btn-react ${isReviewed ? 'active' : ''}" data-action="toggle-read" data-id="${memo.id}" title="管理员审阅并盖章，将通知员工">
          <i class="fas fa-check-double"></i> ${isReviewed ? '已阅' : '审阅'}
        </button>
        <button class="mht-btn-react ${isLiked ? 'active' : ''}" data-action="toggle-like" data-id="${memo.id}" title="管理员点赞，将通知员工">
          <i class="fas fa-thumbs-up"></i> ${isLiked ? '已赞' : '点赞'}
        </button>
      </div>
    ` : '';

    let primaryActionHtml = '';
    if (isAdmin && (dStatus === 'submitted' || (!isCompleted && hasMemoActualDeliverable(memo)))) {
      primaryActionHtml = `
        <button class="mht-btn-confirm" data-memo-id="${memo.id}" type="button" title="确认交付成果合格并归档完成">
          <i class="fas fa-check-circle"></i> 确认成果
        </button>
        <button class="mht-btn-return" data-memo-id="${memo.id}" type="button" title="退回给负责人补充或修改成果">
          <i class="fas fa-undo-alt"></i> 退回
        </button>
      `;
    } else if (!isAdmin && !isCompleted) {
      primaryActionHtml = `
        <button class="mht-btn-submit-delivery" data-memo-id="${memo.id}" type="button" title="打开详情下拉选择成果交付状态（邮件/微信发送审核等）">
          <i class="fas fa-paper-plane"></i> ${dStatus === 'submitted' ? '修改交付' : '选择成果交付'}
        </button>
      `;
    } else {
      primaryActionHtml = `
        <button class="mht-btn-complete ${isCompleted ? 'is-done' : ''}" data-memo-id="${memo.id}" data-completed="${isCompleted ? 'true' : 'false'}" type="button" title="${isCompleted ? '点击重新设为待办状态' : '点击直接标记为已完成'}">
          <i class="fas ${isCompleted ? 'fa-undo' : 'fa-check'}"></i> ${isCompleted ? '设为待办' : '标记完成'}
        </button>
      `;
    }

    const carryOverHtml = !isCompleted ? `
      <button class="mht-btn-carryover" data-memo-id="${memo.id}" type="button" title="将未完成事项结转到下一天日历">
        <i class="fas fa-arrow-right"></i> 转下一天
      </button>
    ` : '';

    const actionsBarHtml = `
      <div class="mht-actions-bar">
        <div class="mht-actions-left">
          ${primaryActionHtml}
          ${carryOverHtml}
        </div>
        ${adminReactHtml}
      </div>
    `;

    tooltip.style.setProperty('--mht-accent', accentColor);
    tooltip.innerHTML = `
      <div class="mht-top-tags">
        ${kindHtml}
        ${ownerHtml}
        <span class="mht-badge ${badgeClass}">${badgeText}</span>
        ${stampsHtml}
      </div>
      <div class="mht-header" style="cursor:pointer;" title="点击查看/编辑完整详情">
        <span class="mht-dot" style="background:${escapeHtml(dotColor)}"></span>
        <div class="mht-title ${isCompleted ? 'is-completed' : ''}">${escapeHtml(memoFullTitle(memo))}</div>
      </div>
      ${deliveryBoxHtml}
      ${memo.contentPreview ? `<div class="mht-content" style="cursor:pointer;" title="点击查看/编辑完整详情">${escapeHtml(memo.contentPreview)}</div>` : ''}
      <div class="mht-meta" style="cursor:pointer;" title="点击查看/编辑完整详情">
        <span><i class="far fa-clock"></i> 截止：${escapeHtml(timeText)}</span>
        <span class="mht-edit-hint">点击编辑 <i class="fas fa-chevron-right"></i></span>
      </div>
      ${actionsBarHtml}
    `;

    positionTooltip(memoItem);
    tooltip.style.pointerEvents = 'auto';
    tooltip.style.visibility = 'visible';
    tooltip.classList.add('visible');
  }

  function positionTooltip(el) {
    if (!el || !el.isConnected) return;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    const ttWidth = tooltip.offsetWidth;
    const spaceRight = window.innerWidth - rect.right;
    let left = spaceRight >= ttWidth + 14 ? rect.right + 8 : rect.left - ttWidth - 8;
    left = Math.max(12, Math.min(left, window.innerWidth - ttWidth - 12));
    let top = rect.top - 10;
    top = Math.max(12, Math.min(top, window.innerHeight - tooltip.offsetHeight - 12));

    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  }

  calendar.addEventListener('mouseover', (e) => {
    if (window.matchMedia?.('(max-width: 768px)').matches) return;
    const memoItem = e.target.closest('.day-memo-item[data-memo-id]');
    if (!memoItem) return;
    showTooltip(memoItem);
  });

  calendar.addEventListener('mouseout', (e) => {
    const memoItem = e.target.closest('.day-memo-item[data-memo-id]');
    if (!memoItem) return;
    const related = e.relatedTarget;
    if (memoItem.contains(related) || tooltip.contains(related)) return;
    scheduleHide();
  });

  tooltip.addEventListener('mouseenter', () => {
    cancelHide();
  });

  tooltip.addEventListener('mouseleave', (e) => {
    const related = e.relatedTarget;
    if (currentTarget && currentTarget.contains(related)) return;
    scheduleHide();
  });

  tooltip.addEventListener('click', async (e) => {
    const confirmBtn = e.target.closest('.mht-btn-confirm');
    if (confirmBtn) {
      e.stopPropagation();
      confirmBtn.disabled = true;
      try {
        const ok = await handleAdminDeliveryReview(confirmBtn.dataset.memoId, 'confirm-delivery');
        if (ok) hideMemoHoverTooltip();
      } catch (err) {
        showGlobalToast(err.message || '确认成果失败', 'error');
      } finally {
        confirmBtn.disabled = false;
      }
      return;
    }

    const returnBtn = e.target.closest('.mht-btn-return');
    if (returnBtn) {
      e.stopPropagation();
      returnBtn.disabled = true;
      try {
        const ok = await handleAdminDeliveryReview(returnBtn.dataset.memoId, 'return-delivery');
        if (ok) hideMemoHoverTooltip();
      } catch (err) {
        showGlobalToast(err.message || '退回修改失败', 'error');
      } finally {
        returnBtn.disabled = false;
      }
      return;
    }

    const submitDeliveryBtn = e.target.closest('.mht-btn-submit-delivery');
    if (submitDeliveryBtn) {
      e.stopPropagation();
      const memoId = submitDeliveryBtn.dataset.memoId;
      hideMemoHoverTooltip();
      await openMemoModal(memoId);
      setTimeout(() => remindSelectDeliverable(), 80);
      return;
    }

    const completeBtn = e.target.closest('.mht-btn-complete');
    if (completeBtn) {
      e.stopPropagation();
      const memoId = completeBtn.dataset.memoId;
      const targetMemo = findKnownMemoById(memoId);
      const wasCompleted = completeBtn.dataset.completed === 'true';
      const nextCompleted = !wasCompleted;
      if (nextCompleted && !canManageWorkspace() && !String(targetMemo?.actualDeliverable || '').trim()) {
        hideMemoHoverTooltip();
        await openMemoModal(memoId);
        setTimeout(() => remindSelectDeliverable(), 80);
        showGlobalToast('请先在【成果交付】下拉框选择交付状态（如：已经邮件交付审核 / 已经微信发送审核）', 'info');
        return;
      }
      completeBtn.disabled = true;
      try {
        const res = await request(`/memos/${memoId}`, {
          method: 'PATCH',
          body: JSON.stringify({ completed: nextCompleted })
        });
        if (res && res.memo) {
          syncMemosLocally(res.memo);
        } else {
          if (targetMemo) targetMemo.completed = nextCompleted;
          renderCalendar();
        }
        if (nextCompleted) {
          const numMemoId = Number(memoId);
          state.engineerNotifications = (state.engineerNotifications || []).filter(
            (n) => Number(n.memoId) !== numMemoId
          );
          if (state.engineerNotifications.length) {
            showEngineerUrgeBanner(state.engineerNotifications);
          } else {
            dismissEngineerUrgeBanner();
          }
          updateReminderBadge();
          void checkEngineerNotifications();
        }
        hideMemoHoverTooltip();
        showGlobalToast(nextCompleted ? '✔ 已标记为完成' : '↺ 已重新设为待办', 'success');
      } catch (err) {
        completeBtn.disabled = false;
        showGlobalToast(err.message || '状态更新失败', 'error');
      }
      return;
    }

    const carryBtn = e.target.closest('.mht-btn-carryover');
    if (carryBtn) {
      e.stopPropagation();
      await carryOverSingleMemoToNextDay(carryBtn.dataset.memoId, carryBtn);
      return;
    }
    const reactBtn = e.target.closest('.mht-btn-react');
    if (reactBtn) {
      e.stopPropagation();
      if (!canManageWorkspace()) return;
      const memoId = reactBtn.dataset.id;
      const action = reactBtn.dataset.action;
      try {
        const res = await request(`/memos/${memoId}/react`, {
          method: 'POST',
          body: JSON.stringify({ action })
        });
        if (res && res.ok) {
          patchKnownMemoFields(memoId, { isReviewed: res.isReviewed, isLiked: res.isLiked });
          setMemoReactions(memoId, { isRead: res.isReviewed, isLiked: res.isLiked });

          const readBtn = tooltip.querySelector('.mht-btn-react[data-action="toggle-read"]');
          const likeBtn = tooltip.querySelector('.mht-btn-react[data-action="toggle-like"]');
          if (readBtn) {
            readBtn.classList.toggle('active', Boolean(res.isReviewed));
            readBtn.innerHTML = `<i class="fas fa-check-double"></i> ${res.isReviewed ? '已阅' : '审阅'}`;
          }
          if (likeBtn) {
            likeBtn.classList.toggle('active', Boolean(res.isLiked));
            likeBtn.innerHTML = `<i class="fas fa-thumbs-up"></i> ${res.isLiked ? '已赞' : '点赞'}`;
          }

          const topTags = tooltip.querySelector('.mht-top-tags');
          if (topTags) {
            topTags.querySelectorAll('.mht-stamp').forEach((s) => s.remove());
            if (res.isReviewed) {
              const sRead = document.createElement('span');
              sRead.className = 'mht-stamp read';
              sRead.title = '管理员已审阅';
              sRead.innerHTML = '<i class="fas fa-check-double"></i> 已阅';
              topTags.appendChild(sRead);
            }
            if (res.isLiked) {
              const sLike = document.createElement('span');
              sLike.className = 'mht-stamp like';
              sLike.title = '管理员点赞';
              sLike.innerHTML = '<i class="fas fa-thumbs-up"></i> +1';
              topTags.appendChild(sLike);
            }
          }

          updateMemoCellStamps(memoId, res.isReviewed, res.isLiked);

          if (state.dailyDetailDate && $('dailyDetailModal')?.classList.contains('active')) {
            loadDailyDetailMemos(state.dailyDetailDate);
          }
        }
      } catch (err) {
        showGlobalToast(err.message || '操作失败', 'error');
      }
      return;
    }

    // 点击悬停卡片非按钮区域，立即打开编辑/查看详情弹窗
    const memoId = tooltip.dataset.memoId || currentTarget?.dataset?.memoId;
    if (memoId) {
      e.stopPropagation();
      hideMemoHoverTooltip();
      await openMemoModal(memoId);
      return;
    }
  });

  window.addEventListener('scroll', () => {
    if (currentTarget) {
      currentTarget = null;
      hideMemoHoverTooltip();
    }
  }, { passive: true });
}

function initCollapsedSidebarTooltips() {
  const sidebar = $('appSidebar');
  if (!sidebar || sidebar.dataset.collapsedTooltipBound === 'true') return;
  sidebar.dataset.collapsedTooltipBound = 'true';

  let tip = $('sidebarHoverTooltip');
  if (!tip) {
    tip = document.createElement('div');
    tip.id = 'sidebarHoverTooltip';
    tip.className = 'sidebar-hover-tooltip';
    document.body.appendChild(tip);
  }

  function hideTip() {
    tip.classList.remove('visible');
  }

  sidebar.addEventListener('mouseover', (e) => {
    if (!sidebar.classList.contains('collapsed') || window.innerWidth <= 768) {
      hideTip();
      return;
    }
    const target = e.target.closest('.nav-item, #sidebarUserCard, #sidebarLogoLink');
    if (!target || target.hidden || target.style.display === 'none') {
      hideTip();
      return;
    }
    if (target.getAttribute('title')) {
      target.dataset.savedTitle = target.getAttribute('title');
      target.removeAttribute('title');
    }
    let label = target.querySelector('.nav-label')?.textContent?.trim()
      || target.dataset.savedTitle
      || '';
    if (target.id === 'sidebarUserCard') {
      const uName = $('serverUserName')?.textContent?.trim() || '当前用户';
      const uRole = $('serverUserRole')?.textContent?.trim() || '';
      label = uRole ? `${uName} · ${uRole}` : uName;
    } else if (target.id === 'sidebarLogoLink') {
      label = '工作日历 PRO';
    }
    if (!label) return;

    tip.textContent = label;
    const rect = target.getBoundingClientRect();
    tip.style.left = `${rect.right + 12}px`;
    tip.style.top = `${rect.top + rect.height / 2}px`;
    tip.classList.add('visible');
  });

  sidebar.addEventListener('mouseout', (e) => {
    const target = e.target.closest('.nav-item, #sidebarUserCard, #sidebarLogoLink');
    if (!target) return;
    if (!target.contains(e.relatedTarget)) {
      hideTip();
    }
  });

  sidebar.addEventListener('click', () => hideTip());
}

function toLocalDateTimeInput(value) {
  if (!value) return '';
  const date = new Date(value);
  if (isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function switchMemoContentTab(mode) {
  const editTab = $('memoTabEdit');
  const previewTab = $('memoTabPreview');
  const toolbar = $('memoTextToolbar');
  const textarea = $('memoContent');
  const preview = $('markdownPreview');
  if (!editTab || !previewTab || !textarea || !preview) return;

  if (mode === 'preview') {
    editTab.classList.remove('active');
    previewTab.classList.add('active');
    if (toolbar) toolbar.style.display = 'none';
    textarea.style.display = 'none';
    textarea.hidden = true;
    preview.style.display = 'block';
    preview.hidden = false;
    preview.classList.remove('is-hidden');
    updateMarkdownPreview();
  } else {
    previewTab.classList.remove('active');
    editTab.classList.add('active');
    if (toolbar) toolbar.style.display = 'flex';
    textarea.style.display = 'block';
    textarea.hidden = false;
    preview.style.display = 'none';
    preview.hidden = true;
    preview.classList.add('is-hidden');
    try {
      textarea.focus({ preventScroll: true });
    } catch (e) {
      textarea.focus();
    }
  }
}

function handleQuickDueChipClick(event) {
  const chip = event.target.closest('.quick-due-chip');
  if (!chip) return;
  const preset = chip.dataset.preset;
  const target = new Date();

  if (preset === 'today-end') {
    target.setHours(18, 0, 0, 0);
  } else if (preset === 'tomorrow-end') {
    target.setDate(target.getDate() + 1);
    target.setHours(18, 0, 0, 0);
  } else if (preset === 'this-friday') {
    const day = target.getDay(); // 0 is Sun, 5 is Fri
    const diff = (5 - day + 7) % 7 || 7;
    target.setDate(target.getDate() + diff);
    target.setHours(18, 0, 0, 0);
  } else if (preset === 'next-monday') {
    const day = target.getDay();
    const diff = (1 - day + 7) % 7 || 7;
    target.setDate(target.getDate() + diff);
    target.setHours(18, 0, 0, 0);
  }

  // 快捷截止时间仅设置“截止时间”，绝不覆盖修改任务的“开始日期”
  const dateInput = $('memoDate');
  if (dateInput && !dateInput.value) {
    dateInput.value = dateKey(new Date());
  }
  setMemoDuePickerValue(toLocalDateTimeInput(target));
  hideMemoCalendarDuePopup();

  document.querySelectorAll('.quick-due-chip').forEach(c => c.classList.remove('active'));
  chip.classList.add('active');
}

function updateMarkdownPreview() {
  const content = $('memoContent')?.value || '';
  const preview = $('markdownPreview');
  const wordCount = $('memoContentWordCount');
  if (wordCount) wordCount.textContent = `${content.length} 字`;
  if (!preview) return;
  if (window.marked && content.trim()) preview.innerHTML = marked.parse(content, { breaks: true, gfm: true });
  else preview.textContent = content.trim() || '预览将在这里显示...';
}

function replaceMemoContentRange(textarea, start, end, replacement, selectionStart, selectionEnd) {
  textarea.setRangeText(replacement, start, end, 'end');
  textarea.setSelectionRange(selectionStart, selectionEnd);
  textarea.focus();
  updateMarkdownPreview();
}

function formatMemoInline(leftMark, rightMark = leftMark, placeholder = '文字') {
  const textarea = $('memoContent');
  if (!textarea) return;
  const { selectionStart: start, selectionEnd: end, value } = textarea;
  const selected = value.slice(start, end) || placeholder;
  const replacement = `${leftMark}${selected}${rightMark}`;
  replaceMemoContentRange(textarea, start, end, replacement, start + leftMark.length, start + leftMark.length + selected.length);
}

function stripMemoHeading(line) {
  return line.replace(/^#{1,6}\s+/, '');
}

function stripMemoListMarker(line) {
  return line.replace(/^\s*(?:- \[[ xX]\]|[-*+]|\d+\.)\s+/, '');
}

function formatMemoLines(formatter, placeholder) {
  const textarea = $('memoContent');
  if (!textarea) return;
  const { selectionStart: start, selectionEnd: end, value } = textarea;
  if (start === end) {
    const replacement = formatter(placeholder, 0);
    const placeholderStart = replacement.indexOf(placeholder);
    const selectStart = start + Math.max(placeholderStart, 0);
    replaceMemoContentRange(textarea, start, end, replacement, selectStart, selectStart + placeholder.length);
    return;
  }

  const lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  const rawLineEnd = end > start && value[end - 1] === '\n' ? end - 1 : end;
  const nextBreak = value.indexOf('\n', rawLineEnd);
  const lineEnd = nextBreak === -1 ? value.length : nextBreak;
  const selectedBlock = value.slice(lineStart, lineEnd);
  const replacement = selectedBlock
    .split('\n')
    .map((line, index) => formatter(line || placeholder, index))
    .join('\n');
  replaceMemoContentRange(textarea, lineStart, lineEnd, replacement, lineStart, lineStart + replacement.length);
}

function applyMemoTextFormat(format) {
  const textarea = $('memoContent');
  if (!textarea) return;

  const actions = {
    h1: () => formatMemoLines((line) => `# ${stripMemoHeading(line)}`, '标题'),
    h2: () => formatMemoLines((line) => `## ${stripMemoHeading(line)}`, '标题'),
    bold: () => formatMemoInline('**'),
    italic: () => formatMemoInline('*'),
    strike: () => formatMemoInline('~~'),
    ul: () => formatMemoLines((line) => `- ${stripMemoListMarker(line)}`, '列表项'),
    ol: () => formatMemoLines((line, index) => `${index + 1}. ${stripMemoListMarker(line)}`, '列表项'),
    task: () => formatMemoLines((line) => `- [ ] ${stripMemoListMarker(line)}`, '待办事项')
  };

  actions[format]?.();
}

function handleMemoTextToolbarClick(event) {
  const button = event.target.closest?.('[data-format]');
  if (!button) return;
  event.preventDefault();
  applyMemoTextFormat(button.dataset.format);
  persistEditorDraft('memo');
}

function applyMemoTemplate(type) {
  const templates = {
    dev: `### 💻 今日研发进度
- [ ] 核心模块设计与编码实现
- [ ] 联调测试与缺陷排查
- [ ] 提交代码评审与更新技术文档

### 📌 关键交付与进展
1. 

### ⚠️ 风险与协助需求
- 无`,
    meeting: `### 📝 会议纪要
- **会议主题**: 
- **参会人员**: 
- **时间地点**: 

### 🎯 核心结论与共识
1. 

### 📋 待办行动项 (Action Items)
- [ ] 事项1 (负责人: , 截止: )
- [ ] 事项2 (负责人: , 截止: )`,
    qa: `### 🔍 质检/测试记录
- **受检项目/版本**: 
- **检验批次/环境**: 

### ⚙️ 检验指标与核查清单
- [ ] 外观与装配标准检查: 合格
- [ ] 核心功能与性能表现: 正常
- [ ] 边界用例与异常恢复: 达标

### 🏁 判定结论
- 检验结果: [合格 / 待复检]`
  };

  const tpl = templates[type];
  if (!tpl) return;
  const textarea = $('memoContent');
  if (!textarea) return;
  const curVal = textarea.value.trim();
  textarea.value = curVal ? `${curVal}\n\n${tpl}` : tpl;
  textarea.focus();
  updateMarkdownPreview();
  persistEditorDraft('memo');
}

function carryOverYesterdayMemos() {
  const currentDateVal = $('memoDate')?.value;
  if (!currentDateVal) return;
  const curDate = new Date(currentDateVal + 'T00:00:00');
  const prevDate = new Date(curDate);
  prevDate.setDate(curDate.getDate() - 1);
  const prevDateKey = dateKey(prevDate);

  const targetUserId = state.selectedUserId !== 'all' ? Number(state.selectedUserId) : state.user?.id;
  
  const allMemos = state.memos || [];
  const yesterdayMemos = allMemos.filter(m => 
    m.date === prevDateKey && 
    (!targetUserId || Number(m.ownerId) === targetUserId) &&
    !m.completed
  );

  if (yesterdayMemos.length === 0) {
    alert(`昨日 (${prevDateKey}) 没有未完成的待办事项，无需结转！`);
    return;
  }

  const carryLines = [];
  yesterdayMemos.forEach(m => {
    carryLines.push(`- [ ] [昨日未完] ${m.title}`);
    if (m.content) {
      const lines = m.content.split('\n');
      lines.forEach(line => {
        const trimmed = line.trim();
        if (trimmed.startsWith('- [ ]')) {
          carryLines.push(`  ${trimmed}`);
        }
      });
    }
  });

  const carryBlock = `### ⏳ 昨日待办结转 (${prevDateKey})\n` + carryLines.join('\n');
  const textarea = $('memoContent');
  if (!textarea) return;
  const curVal = textarea.value.trim();
  textarea.value = curVal ? `${curVal}\n\n${carryBlock}` : carryBlock;
  textarea.focus();
  updateMarkdownPreview();
}

async function autoCarryOverYesterdayMemos(targetDateInput) {
  if (state.dailyRolloverBusy) return;
  const targetDate = targetDateInput instanceof Date
    ? targetDateInput
    : (targetDateInput ? new Date(targetDateInput + 'T00:00:00') : (state.dailyDetailDate || new Date()));
  
  const prevDate = new Date(targetDate);
  prevDate.setDate(targetDate.getDate() - 1);
  const prevKey = dateKey(prevDate);
  const targetKey = dateKey(targetDate);

  const targetUserId = (state.selectedUserId && state.selectedUserId !== 'all')
    ? Number(state.selectedUserId)
    : state.user?.id;
  
  let allMemos = state.memos || [];
  const prevMonthKey = monthKey(prevDate);
  const hasPrevMonth = allMemos.some(m => m.date && m.date.startsWith(prevMonthKey));
  if (!hasPrevMonth) {
    try {
      const res = await request(`/memos?month=${prevMonthKey}`);
      if (Array.isArray(res?.memos)) {
        allMemos = allMemos.concat(res.memos);
      }
    } catch (_) {}
  }

  const uncompleted = allMemos.filter(m =>
    m.date === prevKey &&
    (!targetUserId || Number(m.ownerId) === targetUserId) &&
    !m.completed && !m.rolloverToId
  );

  if (!uncompleted.length) {
    showGlobalToast(`昨日 (${prevKey}) 没有未完成的事项，无需结转！`, 'info');
    return;
  }

  const confirmMsg = `检测到昨日 (${prevKey}) 有 ${uncompleted.length} 个未完成事项：\n` +
    uncompleted.map((m, i) => `• ${m.title}`).join('\n') +
    `\n\n是否顺延至【${targetKey}】？完整正文与交付记录会保留，待验收事项将跳过。`;
  
  const ok = await showAppConfirm(confirmMsg, {
    title: '昨日事项顺延',
    icon: 'fas fa-forward',
    confirmText: '确认顺延'
  });
  if (!ok) return;
  state.dailyRolloverBusy = true;
  const failures = [];
  try {
  let successCount = 0;
  for (const m of uncompleted) {
    try {
      const result = await request(`/memos/${m.id}/rollover`, {
        method: 'POST', body: JSON.stringify({ targetDate: targetKey, dueTime: rolloverDueTime(m, targetKey), reason: '昨日事项结转' })
      });
      syncMemosLocally([result.original, result.memo]);
      successCount++;
    } catch (err) {
      failures.push(`${m.title}：${err.message}`);
    }
  }

  await loadMemos({ force: true });
  if ($('memoModal')?.classList.contains('active')) {
    closeMemoModal();
  }
  if (state.dailyDetailDate) {
    loadDailyDetailMemos(state.dailyDetailDate);
  }
  await loadReminders();
  if (failures.length) {
    showAppAlert(`已结转 ${successCount} 项至 ${targetKey}；跳过或失败 ${failures.length} 项\n${failures.slice(0, 8).join('\n')}`, { title: '顺延结果' });
  } else {
    showGlobalToast(`已结转 ${successCount} 项至 ${targetKey}`, 'success');
  }
  } finally { state.dailyRolloverBusy = false; }
}

function handleMemoTemplateChipsClick(event) {
  const tplBtn = event.target.closest?.('[data-tpl]');
  if (tplBtn) {
    event.preventDefault();
    applyMemoTemplate(tplBtn.dataset.tpl);
    return;
  }
}


function continueOrderedMemoLine(event) {
  if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
  const textarea = event.currentTarget;
  if (!textarea || textarea.selectionStart !== textarea.selectionEnd) return;

  const cursor = textarea.selectionStart;
  const lineStart = textarea.value.lastIndexOf('\n', Math.max(0, cursor - 1)) + 1;
  const lineBeforeCursor = textarea.value.slice(lineStart, cursor);
  const match = /^(\s*)(\d+)\.\s*.*$/.exec(lineBeforeCursor);
  if (!match) return;

  event.preventDefault();
  const nextMarker = `${match[1]}${Number(match[2]) + 1}.`;
  const replacement = `\n${nextMarker}`;
  const cursorAfterMarker = cursor + replacement.length;
  replaceMemoContentRange(textarea, cursor, cursor, replacement, cursorAfterMarker, cursorAfterMarker);
  persistEditorDraft('memo');
}

async function saveMemo() {
  if (state.memoSaveBusy) return;
  persistEditorDraft('memo');
  const draftSession = editorDraftSessions.memo;
  const submittedValues = readMemoEditorValues();
  let submittedRecord;
  try { submittedRecord = draftSession && localStorage.getItem(draftSession.key); } catch (_) {}
  const sessionVersion = state.sessionVersion;
  const title = $('memoTitle').value.trim();
  const dueTime = $('memoDueTime').value;
  if (!title) {
    showGlobalToast('请输入标题', 'warning');
    $('memoTitle')?.focus();
    return;
  }
  if (!dueTime) {
    showGlobalToast('请添加截止时间后再保存', 'warning');
    showMemoDuePickerPopup();
    return;
  }
  const originalMemo = findKnownMemoById(state.selectedMemoId);
  const actualDeliverable = $('memoActualDeliverable')?.value.trim() || '';
  const isRoutine = isRoutineDeliverableChoice(actualDeliverable);
  let isChecked = Boolean($('memoCompleted')?.checked);
  const isAdmin = canManageWorkspace();

  if (!actualDeliverable) {
    remindSelectDeliverable();
    return;
  }

  // 当选择了交付物但未勾选已完成时，居中弹窗提醒是否自动勾选已完成
  if (actualDeliverable && !isChecked) {
    const promptChoice = await showAppConfirm(
      `检测到您已选择成果交付物【${actualDeliverable}】，是否自动勾选【已完成】并保存？`,
      {
        title: '成果交付确认',
        icon: 'fas fa-clipboard-check',
        confirmText: '勾选已完成并保存',
        extraText: '保持未完成直接保存',
        cancelText: '返回编辑',
        confirmVariant: 'success'
      }
    );

    if (promptChoice === false) {
      return;
    }

    if (promptChoice === 'confirm' || promptChoice === true) {
      isChecked = true;
      if ($('memoCompleted')) {
        $('memoCompleted').checked = true;
      }
      syncMemoCompletedState();
    }
  }

  let nextCompleted = isChecked;
  let nextDeliveryStatus = 'in_progress';
  if (isAdmin) {
    if (isChecked) {
      nextCompleted = true;
      nextDeliveryStatus = 'confirmed';
    } else {
      nextCompleted = false;
      nextDeliveryStatus = 'in_progress';
    }
  } else {
    if (isChecked) {
      if (isRoutine) {
        nextCompleted = true;
        nextDeliveryStatus = 'confirmed';
      } else {
        nextCompleted = false;
        nextDeliveryStatus = 'submitted';
      }
    } else {
      nextCompleted = false;
      nextDeliveryStatus = 'in_progress';
    }
  }

  const actualChanged = actualDeliverable !== String(originalMemo?.actualDeliverable || '').trim();
  if (originalMemo && !actualChanged && isChecked === Boolean(originalMemo.completed)) {
    nextCompleted = Boolean(originalMemo.completed);
    nextDeliveryStatus = originalMemo.completed ? 'confirmed' : (originalMemo.deliveryStatus || 'in_progress');
  } else if (originalMemo?.completed && !isChecked && !actualChanged) {
    nextCompleted = false;
    nextDeliveryStatus = 'in_progress';
  }

  const payload = {
    ownerId: draftSession?.ownerId || (state.selectedUserId !== 'all' ? Number(state.selectedUserId) : state.user.id),
    date: $('memoDate').value,
    title,
    content: $('memoContent').value,
    color: state.selectedMemoColor,
    completed: nextCompleted,
    planKind: $('memoWeeklyPlan')?.checked ? 'plan' : 'memo',
    dueTime,
    actualDeliverable,
    deliveryStatus: nextDeliveryStatus
  };
  const isNewMemo = !state.selectedMemoId;
  const editingMemoId = state.selectedMemoId;
  const shouldClearQuickDraft = isNewMemo && state.detailDraftFromQuickAdd;
  const button = $('saveMemo');
  state.memoSaveBusy = true;
  button.disabled = true;
  button.textContent = '保存中…';
  setOperationFeedback('memoSaveFeedback', '');

  // 记录保存前的全局滚动位置与日历格子内滚动位置，确保保存后视野绝不自动滚到最顶部
  const targetDateKey = payload.date;
  const dayMemosEl = targetDateKey ? $(`dayMemos-${targetDateKey}`) : null;
  const dayMemosScrollTop = dayMemosEl ? dayMemosEl.scrollTop : 0;
  const pageScrollX = window.scrollX ?? window.pageXOffset ?? 0;
  const pageScrollY = window.scrollY ?? window.pageYOffset ?? 0;

  let data;
  try {
    if (!isNewMemo && draftSession) {
      const fresh = await request(`/memos/${editingMemoId}`);
      if (!isCurrentSession(sessionVersion)) return;
      if (!fresh?.memo) throw new Error('未能核对事项最新内容');
      const source = memoEditorServerSource(fresh.memo);
      if (!editorDraftValuesEqual(source, draftSession.serverSource)) {
        syncMemosLocally(fresh.memo);
        markEditorSourceChanged('memo', draftSession, memoEditorServerValues(fresh.memo), source, submittedValues);
        setOperationFeedback('memoSaveFeedback', '事项已有新更新，本次尚未提交。请核对最新内容与保留的草稿。');
        return;
      }
      if (!fresh.memo.revision) throw new Error('未能核对事项版本，请刷新页面后重试');
      payload.expectedRevision = fresh.memo.revision;
    }
    data = editingMemoId
      ? await request(`/memos/${editingMemoId}`, { method: 'PATCH', body: JSON.stringify(payload) })
      : await request('/memos', { method: 'POST', body: JSON.stringify(payload) });
  } catch (error) {
    if (error.code === 'EDITOR_VERSION_CONFLICT' && draftSession && isCurrentSession(sessionVersion)) {
      try {
        const fresh = await request(`/memos/${editingMemoId}`);
        if (fresh?.memo && isCurrentSession(sessionVersion)) {
          syncMemosLocally(fresh.memo);
          markEditorSourceChanged('memo', draftSession, memoEditorServerValues(fresh.memo), memoEditorServerSource(fresh.memo), submittedValues);
        }
      } catch (_) {}
    }
    setOperationFeedback('memoSaveFeedback', `保存失败：${error.message}`);
    return;
  } finally {
    state.memoSaveBusy = false;
    button.disabled = false;
    syncMemoCompletedState();
  }
  if (shouldClearQuickDraft && $('quickMemoTitle')) $('quickMemoTitle').value = '';
  try {
    const savedId = data?.memo?.id || state.selectedMemoId;
    if (savedId && actualDeliverable) {
      localStorage.setItem(`calendarMemoDeliverable_${savedId}`, actualDeliverable);
    }
    if (isNewMemo) {
      localStorage.removeItem('calendarDraftDeliverable');
    }
  } catch (_) {}
  const shouldClose = completeEditorDraftSave('memo', draftSession, submittedValues, submittedRecord,
    data?.memo && memoEditorServerValues(data.memo));
  if (!isCurrentSession(sessionVersion)) return;
  if (shouldClose) closeMemoModal();
  else {
    if (isNewMemo && data?.memo?.id) {
      state.selectedMemoId = data.memo.id;
      const oldKey = draftSession.key;
      draftSession.key = `${editorDraftPrefix}:${draftSession.actorId}:memo:edit:${data.memo.id}`;
      draftSession.lastValues = null;
      persistEditorDraft('memo');
      if (!draftSession.storageError) {
        try { localStorage.removeItem(oldKey); } catch (_) {}
      }
      $('deleteMemo').style.display = 'inline-flex';
    }
    if (data?.memo) draftSession.serverSource = memoEditorServerSource(data.memo);
    setOperationFeedback('memoSaveFeedback', '已保存提交时的内容，后续修改仍保留在草稿中。');
  }
  if (!isAdmin && nextDeliveryStatus === 'submitted') {
    showGlobalToast('📦 实际成果已提交，等待管理员确认归档', 'success');
  }
  const savedMemoId = data?.memo?.id || state.selectedMemoId;
  if (savedMemoId && (nextCompleted || nextDeliveryStatus === 'confirmed')) {
    const numMemoId = Number(savedMemoId);
    state.engineerNotifications = (state.engineerNotifications || []).filter(
      (n) => Number(n.memoId) !== numMemoId
    );
    if (state.engineerNotifications.length) {
      showEngineerUrgeBanner(state.engineerNotifications);
    } else {
      dismissEngineerUrgeBanner();
    }
    updateReminderBadge();
    void checkEngineerNotifications();
  }
  try {
    await syncMemoMutationOrReload(data);
  } catch (error) {
    alert(`已保存，但刷新列表失败：${error.message}`);
  }

  // 严格维持保存前的页面视口位置与日历格列表位置，彻底杜绝回弹顶层
  const restoreScroll = () => {
    if (targetDateKey) {
      const updatedDayMemosEl = $(`dayMemos-${targetDateKey}`);
      if (updatedDayMemosEl && dayMemosScrollTop > 0) {
        updatedDayMemosEl.scrollTop = dayMemosScrollTop;
      }
    }
    if ((window.scrollY ?? window.pageYOffset ?? 0) !== pageScrollY || (window.scrollX ?? window.pageXOffset ?? 0) !== pageScrollX) {
      window.scrollTo({ left: pageScrollX, top: pageScrollY, behavior: 'instant' });
    }
  };
  restoreScroll();
  window.requestAnimationFrame(restoreScroll);
  setTimeout(restoreScroll, 50);
}

async function deleteMemo() {
  if (!state.selectedMemoId) return;
  const ok = await showAppConfirm('确认删除这个备忘录？', {
    title: '删除备忘录',
    icon: 'fas fa-trash-alt',
    confirmText: '删除',
    isDanger: true
  });
  if (!ok) return;
  const memoId = state.selectedMemoId;
  const draftSession = editorDraftSessions.memo;
  const sessionVersion = state.sessionVersion;
  const memo = findKnownMemoById(memoId);
  const targetDateKey = memo?.date;
  const dayMemosEl = targetDateKey ? $(`dayMemos-${targetDateKey}`) : null;
  const dayMemosScrollTop = dayMemosEl ? dayMemosEl.scrollTop : 0;
  const pageScrollX = window.scrollX ?? window.pageXOffset ?? 0;
  const pageScrollY = window.scrollY ?? window.pageYOffset ?? 0;

  try {
    await request(`/memos/${memoId}`, { method: 'DELETE' });
    if (draftSession) {
      try { localStorage.removeItem(draftSession.key); } catch (_) {}
      if (editorDraftSessions.memo === draftSession) editorDraftSessions.memo = null;
    }
    if (!isCurrentSession(sessionVersion)) return;
    if (String(state.selectedMemoId) === String(memoId)) closeMemoModal();
    const numMemoId = Number(memoId);
    state.engineerNotifications = (state.engineerNotifications || []).filter(
      (n) => Number(n.memoId) !== numMemoId
    );
    if (state.engineerNotifications.length) {
      showEngineerUrgeBanner(state.engineerNotifications);
    } else {
      dismissEngineerUrgeBanner();
    }
    updateReminderBadge();
    void checkEngineerNotifications();

    removeMemosLocally(memoId);
    showGlobalToast('备忘录已删除', 'success');

    const restoreScroll = () => {
      if (targetDateKey) {
        const updatedDayMemosEl = $(`dayMemos-${targetDateKey}`);
        if (updatedDayMemosEl && dayMemosScrollTop > 0) {
          updatedDayMemosEl.scrollTop = dayMemosScrollTop;
        }
      }
      if ((window.scrollY ?? window.pageYOffset ?? 0) !== pageScrollY || (window.scrollX ?? window.pageXOffset ?? 0) !== pageScrollX) {
        window.scrollTo({ left: pageScrollX, top: pageScrollY, behavior: 'instant' });
      }
    };
    restoreScroll();
    window.requestAnimationFrame(restoreScroll);
    setTimeout(restoreScroll, 50);
  } catch (error) {
    showGlobalToast(`删除失败：${error.message || '网络请求异常'}`, 'error');
  }
}

function openDailyDetailModal(date, { allowEmpty = false, preserveFilter = false } = {}) {
  const targetDate = date instanceof Date ? new Date(date) : new Date(date);
  state.dailyDetailDate = targetDate;
  if (!preserveFilter) state.dailyDetailFilter = 'all';
  const key = dateKey(targetDate);
  const memos = getVisibleGridMemos().filter((memo) => memo.date === key);

  // 从日历点击空日期时直接展开详细新建窗；但在每日详情弹窗内左右翻天时保留弹窗
  if (!allowEmpty && memos.length === 0) {
    openMemoModal(null, targetDate);
    return;
  }

  const weekNames = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const cnInfo = getChineseCalendarDayInfo(targetDate);
  const cnSuffix = [
    weekNames[targetDate.getDay()],
    cnInfo.lunarFull,
    cnInfo.festival || cnInfo.solarTerm || '',
    cnInfo.badge === '休' ? `[休·${cnInfo.holidayName || '假期'}]` : (cnInfo.badge === '班' ? '[班·调休]' : '')
  ].filter(Boolean).join(' · ');
  const dateStr = `${targetDate.getFullYear()}年${targetDate.getMonth() + 1}月${targetDate.getDate()}日（${cnSuffix}）`;
  const dateTitle = $('dailyDetailDate');
  if (dateTitle) dateTitle.textContent = dateStr;
  loadDailyDetailMemos(targetDate);
  if (!$('dailyDetailModal')?.classList.contains('active')) {
    showDialog('dailyDetailModal', 'quickMemoTitle');
  }
}

async function shiftDailyDetailDay(delta) {
  const cur = state.dailyDetailDate instanceof Date ? new Date(state.dailyDetailDate) : new Date();
  if (delta === 0) {
    cur.setTime(Date.now());
  } else {
    cur.setDate(cur.getDate() + delta);
  }
  const targetMonth = monthKey(cur);
  const visibleKeys = visibleMonths().map(monthKey);
  if (!visibleKeys.includes(targetMonth)) {
    state.currentDate = new Date(cur.getFullYear(), cur.getMonth(), 1);
    const targetRangeKey = currentMemoRangeKey();
    const cached = state.memoMonthCache ? state.memoMonthCache.get(currentMemoCacheKey(targetRangeKey)) : null;
    if (cached && Array.isArray(cached.memos)) {
      state.memos = cached.memos;
      state.memoEtag = cached.etag || '';
      state.memoRangeKey = targetRangeKey;
      refreshMemoViews();
    } else {
      await loadMemos();
    }
  }
  openDailyDetailModal(cur, { allowEmpty: true, preserveFilter: true });
}

function closeDailyDetailModal() {
  hideDialog('dailyDetailModal');
}

function getWeekRange(refDate = new Date()) {
  const d = new Date(refDate);
  d.setHours(0, 0, 0, 0);
  const day = d.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(d);
  monday.setDate(d.getDate() + diffToMonday);

  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  sunday.setHours(23, 59, 59, 999);

  const nextMonday = new Date(monday);
  nextMonday.setDate(monday.getDate() + 7);

  const nextSunday = new Date(nextMonday);
  nextSunday.setDate(nextMonday.getDate() + 6);
  nextSunday.setHours(23, 59, 59, 999);

  return { monday, sunday, nextMonday, nextSunday };
}

function getWeekInfo(d) {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const year = date.getUTCFullYear();
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return { year, number: Math.ceil((((date - yearStart) / 86400000) + 1) / 7) };
}

function formatMemoDue(m) {
  if (!m.dueTime) return '18:00';
  const d = new Date(m.dueTime);
  if (Number.isNaN(d.getTime())) return '18:00';
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function weeklyDataRequest() {
  const { monday, nextMonday, nextSunday } = getWeekRange(state.weeklyPlanDate);
  const startMonth = monthKey(monday);
  const months = (nextSunday.getFullYear() - monday.getFullYear()) * 12
    + nextSunday.getMonth() - monday.getMonth() + 1;
  const userId = canManageWorkspace() ? 'all' : String(state.user?.id || '');
  return { monday, nextMonday, nextSunday, startMonth, months, userId,
    key: `${dateKey(monday)}:${startMonth}:${months}:${userId}` };
}

async function loadWeeklyPlanData({ force = false, silent = false } = {}) {
  if (state.activeView !== 'weeklyPlan') return;
  const { monday, startMonth, months, userId, key } = weeklyDataRequest();
  if (!force && (state.weeklyDataRangeKey === key || state.weeklyDataLoadingKey === key || state.weeklyDataErrorKey === key)) return;
  const canConditional = Boolean(silent && state.weeklyDataRangeKey === key && !state.weeklyDataError);
  const version = ++state.weeklyRequestVersion;
  state.weeklyRequestController?.abort();
  const controller = new AbortController();
  state.weeklyRequestController = controller;
  let timedOut = false;
  let shouldRender = !silent;
  const timeout = window.setTimeout(() => { timedOut = true; controller.abort(); }, 20000);
  if (!silent) state.weeklyDataLoadingKey = key;
  state.weeklyDataErrorKey = '';
  state.weeklyDataError = '';
  const refreshIcon = $('wpPageRefreshBtn')?.querySelector('i');
  if (refreshIcon && !silent) refreshIcon.classList.add('fa-spin');
  try {
    const params = new URLSearchParams({ startMonth, months: String(months), userId });
    const summariesParams = new URLSearchParams({
      startWeek: dateKey(monday), weeks: '2', userId
    });
    const memoHeaders = canConditional && state.weeklyMemosEtag ? { 'If-None-Match': state.weeklyMemosEtag } : {};
    const summaryHeaders = canConditional && state.weeklySummariesEtag ? { 'If-None-Match': state.weeklySummariesEtag } : {};
    const [memoData, summaryData] = await Promise.all([
      request(`/memos?${params}`, { headers: memoHeaders, signal: controller.signal }),
      request(`/memos/weekly-summaries?${summariesParams}`, { headers: summaryHeaders, signal: controller.signal })
    ]);
    if (version !== state.weeklyRequestVersion || state.activeView !== 'weeklyPlan') return;
    if (!memoData.notModified) {
      if (!Array.isArray(memoData.memos)) throw new Error('周计划数据格式无效');
      state.weeklyMemos = sortMemosForCalendar(memoData.memos);
      state.weeklyMemosEtag = memoData.etag || '';
      shouldRender = true;
    }
    if (!summaryData.notModified) {
      if (!Array.isArray(summaryData.summaries)) throw new Error('周计划数据格式无效');
      state.weeklySummaries = summaryData.summaries;
      state.weeklySummariesEtag = summaryData.etag || '';
      shouldRender = true;
    }
    state.weeklyDataRangeKey = key;
  } catch (error) {
    if ((error.name === 'AbortError' && !timedOut) || version !== state.weeklyRequestVersion) return;
    state.weeklyDataErrorKey = key;
    state.weeklyDataError = timedOut ? '请求超时，请检查网络后重试' : (error.message || '加载失败');
    shouldRender = true;
  } finally {
    window.clearTimeout(timeout);
    if (version === state.weeklyRequestVersion) {
      state.weeklyDataLoadingKey = '';
      state.weeklyRequestController = null;
      if (refreshIcon) refreshIcon.classList.remove('fa-spin');
      if (shouldRender) renderWeeklyPlanPage();
    }
  }
}

function shiftWeeklyPlanWeek(offset) {
  const cur = new Date(state.weeklyPlanDate || new Date());
  cur.setDate(cur.getDate() + offset * 7);
  state.weeklyPlanDate = cur;
  state.weeklyMobileDay = null;
  renderWeeklyPlanPage();
}

function setWeeklyPlanToCurrentWeek() {
  state.weeklyPlanDate = new Date();
  state.weeklyMobileDay = null;
  renderWeeklyPlanPage();
}

function switchWeeklyPlanView(view) {
  state.weeklyPlanView = view;
  $('wpPageViewPersonalBtn')?.classList.toggle('active', view === 'personal');
  $('wpPageViewTeamBtn')?.classList.toggle('active', view === 'team');
  renderWeeklyPlanPage();
}

function showWeeklyFeedback(message, type = 'success') {
  const container = $('wpWorkspaceBody');
  if (!container) return;
  const old = container.querySelector('.wp-feedback-toast');
  if (old) old.remove();
  const toast = document.createElement('div');
  toast.className = `wp-feedback-toast operation-feedback ${type}`;
  toast.style.margin = '0 0 14px';
  toast.innerHTML = `<i class="fas fa-check-circle"></i> ${escapeHtml(message)}`;
  container.prepend(toast);
  setTimeout(() => toast.remove(), 3500);
}

function getWeeklyTargetUserId() {
  if (canManageWorkspace() && state.weeklyTargetUserId) {
    const exists = (state.users || []).some(u => Number(u.id) === Number(state.weeklyTargetUserId));
    if (exists) return Number(state.weeklyTargetUserId);
  }
  return Number(state.user?.id);
}

function setWeeklyTargetUserId(userId) {
  if (!canManageWorkspace()) return;
  state.weeklyTargetUserId = userId ? Number(userId) : null;
}

function viewMyWeeklyPlan() {
  state.weeklyTargetUserId = Number(state.user?.id);
  state.weeklyPlanView = 'personal';
  renderWeeklyPlanPage();
}

function weeklySummaryFor(ownerId, weekStart) {
  return state.weeklySummaries.find(s => Number(s.ownerId) === Number(ownerId) && s.weekStart === weekStart)
    || { ownerId, weekStart, goals: '', deliverables: '', actual: '', risks: '' };
}

function renderWeeklyMilestoneBar(ownerId, weekStart) {
  const summary = weeklySummaryFor(ownerId, weekStart);
  const hasGoals = Boolean(summary.goals?.trim());
  const hasDeliverables = Boolean(summary.deliverables?.trim());

  if (hasGoals || hasDeliverables) {
    const goalSummary = summary.goals ? summary.goals.split('\n')[0] : '';
    const deliverableSummary = summary.deliverables ? summary.deliverables.split('\n')[0] : '';
    return `
      <div class="wp-milestone-bar has-content" onclick="openWeeklySummaryDialog()" title="点击编辑本周目标、交付物与复盘">
        <div class="wp-milestone-content">
          <div class="wp-milestone-pill goal">
            <span class="wp-pill-badge"><i class="fas fa-flag"></i> 目标</span>
            <span class="wp-pill-text">${escapeHtml(goalSummary)}</span>
          </div>
          ${hasDeliverables ? `
          <div class="wp-milestone-pill deliverable">
            <span class="wp-pill-badge deliverable"><i class="fas fa-box-open"></i> 交付物</span>
            <span class="wp-pill-text">${escapeHtml(deliverableSummary)}</span>
          </div>
          ` : ''}
        </div>
        <button type="button" class="wp-milestone-btn" onclick="event.stopPropagation();openWeeklySummaryDialog()">
          <i class="fas fa-pen"></i> 编辑复盘
        </button>
      </div>`;
  }

  return `
    <div class="wp-milestone-bar is-empty wp-goal-lock-banner" title="请先设定本周目标，才能添加每日计划">
      <div class="wp-goal-lock-left">
        <span class="wp-goal-lock-icon"><i class="fas fa-lock"></i></span>
        <div class="wp-goal-lock-text">
          <strong>尚未设定本周目标</strong>
          <span>请先填写本周核心目标与交付物，才能开始排列每日计划</span>
        </div>
      </div>
      <button type="button" class="wp-goal-set-cta" onclick="openWeeklySummaryDialog()">
        <i class="fas fa-bullseye"></i> 立即设定目标与交付
      </button>
    </div>`;
}

async function openWeeklySummaryDialog() {
  finishEditorDraft('weekly');
  const targetUserId = getWeeklyTargetUserId();
  const { monday, sunday } = getWeekRange(state.weeklyPlanDate);
  const monKey = dateKey(monday);
  const sunKey = dateKey(sunday);
  const weekInfo = getWeekInfo(monday);
  const openVersion = ++weeklyEditorOpenVersion;
  const navigationVersion = editorNavigationVersion;
  const sessionVersion = state.sessionVersion;
  let summary;
  try {
    summary = await fetchWeeklyEditorSummary(targetUserId, monKey);
  } catch (error) {
    if (isCurrentSession(sessionVersion) && openVersion === weeklyEditorOpenVersion) {
      showGlobalToast(`未能读取最新周目标：${error.message}，本机草稿仍保留。`, 'warning');
    }
    return;
  }
  if (!isCurrentSession(sessionVersion) || state.activeView !== 'weeklyPlan' || openVersion !== weeklyEditorOpenVersion
      || navigationVersion !== editorNavigationVersion
      || monKey !== dateKey(getWeekRange(state.weeklyPlanDate).monday)) return;
  state.weeklySummaries = state.weeklySummaries.filter(s =>
    !(Number(s.ownerId) === Number(targetUserId) && s.weekStart === monKey));
  state.weeklySummaries.push(summary);

  const periodElem = $('wpSummaryPeriod');
  if (periodElem) {
    periodElem.textContent = `${weekInfo.year}年 第${weekInfo.number}周 (${monKey} ~ ${sunKey})`;
  }
  const titleElem = $('wpSummaryTitle');
  if (titleElem) {
    const isOtherUser = canManageWorkspace() && targetUserId !== Number(state.user?.id);
    const targetUser = isOtherUser ? (state.users || []).find(u => Number(u.id) === targetUserId) : null;
    const targetName = targetUser?.displayName || targetUser?.username || '';
    titleElem.innerHTML = targetName
      ? `<i class="fas fa-bullseye text-primary"></i> 【${escapeHtml(targetName)}】本周目标与复盘`
      : '<i class="fas fa-bullseye text-primary"></i> 本周目标与复盘';
  }
  const fGoals = $('wpFieldGoals');
  const fDeliv = $('wpFieldDeliverables');
  const fActual = $('wpFieldActual');
  const fRisks = $('wpFieldRisks');
  if (fGoals) fGoals.value = summary.goals || '';
  if (fDeliv) fDeliv.value = summary.deliverables || '';
  if (fActual) fActual.value = summary.actual || '';
  if (fRisks) fRisks.value = summary.risks || '';

  const dialog = $('wpSummaryDialog');
  if (dialog) {
    setupDialogBackdropClose('wpSummaryDialog');
    startEditorDraft('weekly', `${targetUserId}:${monKey}`, targetUserId, readWeeklyEditorValues, applyWeeklyEditorValues);
    editorDraftSessions.weekly.weekStart = monKey;
    editorDraftSessions.weekly.serverSource = weeklyEditorServerValues(summary);
    dialog.showModal();
    fGoals?.focus();
  }
}

async function saveWeeklySummaryFromDialog() {
  if ($('wpSaveSummaryBtn')?.disabled) return;
  persistEditorDraft('weekly');
  const draftSession = editorDraftSessions.weekly;
  const submittedValues = readWeeklyEditorValues();
  let submittedRecord;
  try { submittedRecord = draftSession && localStorage.getItem(draftSession.key); } catch (_) {}
  const sessionVersion = state.sessionVersion;
  const targetUserId = draftSession?.ownerId || getWeeklyTargetUserId();
  const monKey = draftSession?.weekStart || dateKey(getWeekRange(state.weeklyPlanDate).monday);
  const payload = {
    ownerId: targetUserId,
    goals: $('wpFieldGoals')?.value.trim() || '',
    deliverables: $('wpFieldDeliverables')?.value.trim() || '',
    actual: $('wpFieldActual')?.value.trim() || '',
    risks: $('wpFieldRisks')?.value.trim() || ''
  };

  const saveBtn = $('wpSaveSummaryBtn');
  const originalText = saveBtn ? saveBtn.textContent : '保存目标与复盘';
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = '保存中…';
  }

  try {
    const fresh = await fetchWeeklyEditorSummary(targetUserId, monKey);
    if (!isCurrentSession(sessionVersion)) return;
    const source = weeklyEditorServerValues(fresh);
    if (draftSession && !editorDraftValuesEqual(source, draftSession.serverSource)) {
      state.weeklySummaries = state.weeklySummaries.filter(s =>
        !(Number(s.ownerId) === Number(targetUserId) && s.weekStart === monKey));
      state.weeklySummaries.push(fresh);
      markEditorSourceChanged('weekly', draftSession, source, source, submittedValues);
      showWeeklyFeedback('周目标已有新更新，本次尚未提交。草稿已保留，请核对后再保存。', 'warning');
      return;
    }
    payload.expectedRevision = fresh.revision || 'new';
    const data = await request(`/memos/weekly-summaries/${monKey}`, {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
    const wasCurrentEditor = editorDraftSessions.weekly === draftSession;
    const shouldClose = completeEditorDraftSave('weekly', draftSession, submittedValues, submittedRecord,
      data?.summary && weeklyEditorServerValues(data.summary));
    if (!isCurrentSession(sessionVersion)) return;
    state.weeklySummaries = state.weeklySummaries.filter(s =>
      !(Number(s.ownerId) === Number(targetUserId) && s.weekStart === monKey));
    state.weeklySummaries.push(data.summary);
    state.weeklySummariesEtag = '';
    if (shouldClose && wasCurrentEditor) $('wpSummaryDialog')?.close();
    if (!shouldClose && draftSession) draftSession.serverSource = weeklyEditorServerValues(data.summary);
    renderWeeklyPlanPage();
    showWeeklyFeedback(shouldClose ? '本周目标与复盘已保存' : '已保存提交时的内容，后续修改仍保留在草稿中。');
  } catch (err) {
    if (err.code === 'EDITOR_VERSION_CONFLICT' && draftSession && isCurrentSession(sessionVersion)) {
      try {
        const fresh = await fetchWeeklyEditorSummary(targetUserId, monKey);
        if (isCurrentSession(sessionVersion)) {
          const source = weeklyEditorServerValues(fresh);
          markEditorSourceChanged('weekly', draftSession, source, source, submittedValues);
        }
      } catch (_) {}
    }
    alert(`保存失败：${err.message}`);
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = originalText;
    }
  }
}

function selectWeeklyMobileDay(index) {
  if (!Number.isInteger(index) || index < 0 || index > 6) return;
  state.weeklyMobileDay = index;
  renderWeeklyPlanPage();
}

function renderWeeklyPlanPage() {
  const page = $('weeklyPlanPage');
  if (!page || state.activeView !== 'weeklyPlan') return;

  const { monday, sunday, nextMonday, nextSunday } = getWeekRange(state.weeklyPlanDate);
  const weekInfo = getWeekInfo(monday);
  const monKey = dateKey(monday);
  const sunKey = dateKey(sunday);
  const nextMonKey = dateKey(nextMonday);
  const nextSunKey = dateKey(nextSunday);

  const weekLabel = $('wpPageWeekLabel');
  if (weekLabel) {
    weekLabel.textContent = `${weekInfo.year}年 第${weekInfo.number}周 (${monday.getMonth() + 1}/${monday.getDate()} ~ ${sunday.getMonth() + 1}/${sunday.getDate()})`;
  }

  const targetUserId = getWeeklyTargetUserId();
  const targetUserBar = $('wpTargetUserBar');
  const targetUserSelect = $('wpTargetUserSelect');
  const viewMyPlanBtn = $('wpViewMyPlanBtn');
  if (targetUserBar && targetUserSelect) {
    if (canManageWorkspace() && state.weeklyPlanView === 'personal') {
      targetUserBar.style.display = 'inline-flex';
      const users = state.users || [];
      const currentSelected = String(targetUserId);
      targetUserSelect.innerHTML = users.map(u => {
        const isSelf = Number(u.id) === Number(state.user?.id);
        const name = u.displayName || u.username;
        return `<option value="${u.id}" ${String(u.id) === currentSelected ? 'selected' : ''}>${escapeHtml(name)}${isSelf ? ' (我)' : ''}</option>`;
      }).join('');
      targetUserSelect.onchange = (e) => {
        state.weeklyTargetUserId = Number(e.target.value);
        renderWeeklyPlanPage();
      };
      if (viewMyPlanBtn) {
        viewMyPlanBtn.style.display = (targetUserId !== Number(state.user?.id)) ? 'inline-flex' : 'none';
        viewMyPlanBtn.onclick = () => viewMyWeeklyPlan();
      }
    } else {
      targetUserBar.style.display = 'none';
    }
  }

  const viewToggle = $('wpPageViewToggle');
  if (viewToggle) {
    viewToggle.style.display = canManageWorkspace() ? 'inline-flex' : 'none';
    $('wpPageViewPersonalBtn')?.classList.toggle('active', state.weeklyPlanView === 'personal');
    $('wpPageViewTeamBtn')?.classList.toggle('active', state.weeklyPlanView === 'team');
  }

  const copyBtn = $('wpPageCopyReportBtn');
  if (copyBtn) {
    copyBtn.style.display = (state.weeklyPlanView === 'team') ? 'none' : 'inline-flex';
  }
  const exportBtn = $('wpPageExportTeamReportBtn');
  if (exportBtn) exportBtn.hidden = !canManageWorkspace() || state.weeklyPlanView !== 'team';

  const workspaceBody = $('wpWorkspaceBody');
  const statsGroup = $('wpPageStatsGroup');
  if (!workspaceBody) return;
  const requestKey = weeklyDataRequest().key;
  if (state.weeklyDataRangeKey !== requestKey && state.weeklyDataLoadingKey !== requestKey && state.weeklyDataErrorKey !== requestKey) {
    void loadWeeklyPlanData();
  }
  let loadFeedback = $('wpLoadFeedback');
  if (!loadFeedback) {
    loadFeedback = document.createElement('div');
    loadFeedback.id = 'wpLoadFeedback';
    loadFeedback.className = 'operation-feedback warning';
    loadFeedback.setAttribute('role', 'alert');
    workspaceBody.before(loadFeedback);
  }
  const hasLoadError = state.weeklyDataErrorKey === requestKey;
  loadFeedback.style.display = hasLoadError ? 'flex' : 'none';
  if (hasLoadError) {
    loadFeedback.innerHTML = `<span>周计划加载失败：${escapeHtml(state.weeklyDataError)}</span><button type="button" class="btn btn-secondary btn-sm">重新加载</button>`;
    loadFeedback.querySelector('button').onclick = () => loadWeeklyPlanData({ force: true });
  }
  if (state.weeklyDataRangeKey !== requestKey) {
    if (statsGroup) statsGroup.innerHTML = '';
    workspaceBody.innerHTML = `<div class="empty-state"><p>${hasLoadError ? '本周数据尚未加载，请点击重新加载' : '正在加载本周事项与复盘…'}</p></div>`;
    return;
  }

  // Ensure weeklyMemos is seeded from cached state.memos so rendering is 0ms instant
  if (!state.weeklyMemos || state.weeklyMemos.length === 0) {
    const start = dateKey(monday);
    const end = dateKey(nextSunday);
    state.weeklyMemos = state.memos.filter(m => m.date >= start && m.date <= end);
  }

  const teamView = state.weeklyPlanView === 'team' && canManageWorkspace();
  const userMemos = state.weeklyMemos.filter(m => Number(m.ownerId) === targetUserId);
  const scopedMemos = teamView ? state.weeklyMemos : userMemos;
  const thisWeekMemos = scopedMemos.filter(m => m.planKind === 'plan' && m.date >= monKey && m.date <= sunKey);
  const nextWeekMemos = scopedMemos.filter(m => m.date >= nextMonKey && m.date <= nextSunKey);

  const completed = thisWeekMemos.filter(m => m.completed);
  const open = thisWeekMemos.filter(m => !m.completed && !m.rolloverToId);
  const overdue = open.filter(m => m.dueTime && new Date(m.dueTime).getTime() < Date.now());
  const rolledOver = thisWeekMemos.filter(m => m.rolloverToId);
  const planRate = thisWeekMemos.length
    ? `${Math.round((completed.length / thisWeekMemos.length) * 100)}%` : '—';

  // 顶部卡片内紧凑指标状态条（无多余大卡片侵占视线）
  if (statsGroup) {
    statsGroup.innerHTML = `
      <span class="wp-stat-chip total" title="本周计划数"><i class="fas fa-tasks"></i> 计划 <strong>${thisWeekMemos.length}</strong><span class="hide-mobile"> 项</span></span>
      <span class="wp-stat-chip done" title="已完成计划数"><i class="fas fa-check-circle"></i> 完成 <strong>${completed.length}</strong></span>
      ${open.length ? `<span class="wp-stat-chip pending" title="尚未完成的计划"><i class="fas fa-clock"></i> 待办 <strong>${open.length}</strong></span>` : ''}
      ${overdue.length ? `<span class="wp-stat-chip pending" title="已过截止时间"><i class="fas fa-exclamation-circle"></i> 逾期 <strong>${overdue.length}</strong></span>` : ''}
      ${rolledOver.length ? `<span class="wp-stat-chip" title="保留原记录的顺延计划">顺延 <strong>${rolledOver.length}</strong></span>` : ''}
      <span class="wp-stat-chip rate" title="本周计划完成率；无计划时不计算"><i class="fas fa-chart-line"></i> 达成 <strong>${planRate}</strong></span>
      <span class="wp-stat-chip next" role="button" tabindex="0" style="cursor:pointer;" onclick="shiftWeeklyPlanWeek(1)" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();shiftWeeklyPlanWeek(1);}" title="下周（${nextMonKey} ~ ${nextSunKey}）已预排事项数（含周计划与日历），点击切换查看下周"><i class="far fa-calendar-check"></i> <span class="hide-mobile">下周</span>预排 <strong>${nextWeekMemos.length}</strong></span>
    `;
  }

  if (teamView) {
    renderTeamWeeklyPlanView(workspaceBody, monKey, sunKey);
    return;
  }

  // Personal View: Generate 7 Days columns (Monday through Sunday)
  const dayNames = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const weekDays = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    const dKey = dateKey(d);
    const isToday = (dKey === dateKey(new Date()));
    const dMemos = userMemos.filter(m => m.date === dKey);
    weekDays.push({
      dateKey: dKey,
      dayName: dayNames[i],
      dateLabel: `${d.getMonth() + 1}/${d.getDate()}`,
      isToday,
      memos: dMemos
    });
  }

  const todayIndex = weekDays.findIndex(day => day.isToday);
  const mobileDayIndex = state.weeklyMobileDay ?? (todayIndex >= 0 ? todayIndex : 0);
  const boardEmpty = weekDays.every(day => day.memos.length === 0);

  // 互锁：必须先设置本周目标才允许添加每日计划
  const thisWeekSummary = weeklySummaryFor(targetUserId, monKey);
  const hasGoals = Boolean(thisWeekSummary.goals?.trim());

  // Only overdue plans are called out; future plans remain ordinary pending work.
  const personalOverdue = overdue.filter(m => Number(m.ownerId) === targetUserId);
  const rolloverBannerHtml = personalOverdue.length > 0 ? `
    <div class="wp-rollover-banner">
      <div class="wp-rollover-banner-head">
        <div class="wp-rollover-banner-title">
          <i class="fas fa-exclamation-circle text-warning"></i>
          <span>本周有 <strong>${personalOverdue.length}</strong> 项计划已逾期：</span>
        </div>
        <button type="button" class="wp-rollover-batch-btn" onclick="rollOverAllPendingToNextWeek()" title="将本周未完成的全部事项一键顺延流转至下周一">
          <i class="fas fa-angle-double-right"></i> 全部顺延滚入下周
        </button>
      </div>
      <div class="wp-rollover-banner-chips">
        ${personalOverdue.map(m => `
          <div class="wp-rollover-banner-chip">
            <span class="wp-chip-name" title="${escapeHtml(m.title)}">${escapeHtml(m.title)}</span>
            <button type="button" class="wp-chip-action-btn" onclick="rollOverMemoToNextWeek('${m.id}')" title="将此项流转到下周一">
              <i class="fas fa-share"></i> 滚入下周
            </button>
          </div>
        `).join('')}
      </div>
    </div>
  ` : '';

  workspaceBody.innerHTML = `
    ${renderWeeklyMilestoneBar(targetUserId, monKey)}
    ${rolloverBannerHtml}
    <div class="wp-board-container">
      <div class="wp-mobile-days" aria-label="选择工作日">
        ${weekDays.map((day, index) => `<button type="button" class="${index === mobileDayIndex ? 'active' : ''}" onclick="selectWeeklyMobileDay(${index})" aria-pressed="${index === mobileDayIndex}">${day.dayName.slice(1)}<small>${day.dateLabel}</small></button>`).join('')}
      </div>
      <div class="wp-columns-grid">
        ${weekDays.map((day, index) => {
          const dayTotal = day.memos.length;
          const dayDone = day.memos.filter(m => m.completed).length;
          const dayRate = dayTotal > 0 ? Math.round((dayDone / dayTotal) * 100) : 0;
          const isAllDone = dayTotal > 0 && dayDone === dayTotal;
          const cnInfo = getChineseCalendarDayInfo(day.dateKey);
          return `
          <div class="wp-day-column ${day.isToday ? 'is-today' : ''} ${index === mobileDayIndex ? 'is-mobile-selected' : ''}" data-date-key="${day.dateKey}" ondragover="onWeeklyColDragOver(event)" ondragleave="onWeeklyColDragLeave(event)" ondrop="onWeeklyColDrop(event, '${day.dateKey}')">
            <div class="wp-day-col-header">
              <div class="wp-day-date-box" title="${escapeHtml(cnInfo.tooltip)}">
                <span class="wp-day-name">${day.dayName}</span>
                <span class="wp-day-date">${day.dateLabel}</span>
                ${cnInfo.badge ? `<span class="cn-holiday-badge ${cnInfo.badge === '休' ? 'is-rest' : 'is-work'}">${cnInfo.badge}</span>` : ''}
                ${cnInfo.label ? `<span class="cn-day-sub is-${cnInfo.labelType}">${escapeHtml(cnInfo.label)}</span>` : ''}
              </div>
              ${day.isToday ? '<span class="wp-today-badge">今日</span>' : ''}
              <span class="wp-day-count-badge ${isAllDone ? 'all-done' : ''}" title="${dayTotal > 0 ? `已完成 ${dayDone}/${dayTotal} 项 (${dayRate}%)` : '当日暂无事项'}">${dayTotal > 0 ? `${dayDone}/${dayTotal}` : '0项'}</span>
            </div>
            <div class="wp-day-progress-track" title="当日完成度 ${dayRate}%">
              <div class="wp-day-progress-fill ${isAllDone ? 'is-complete' : ''}" style="width: ${dayRate}%;"></div>
            </div>

            <div class="wp-day-quick-add${hasGoals ? '' : ' is-locked'}">
              ${hasGoals
                ? `<input type="text" class="wp-day-input" placeholder="+ 添加计划，回车保存" title="回车保存，默认截止18:00" onkeydown="if(event.key==='Enter')addPlanForSpecificDate('${day.dateKey}', this)">`
                : `<button type="button" class="wp-day-locked-hint" onclick="openWeeklySummaryDialog()" title="请先设定本周目标">
                    <i class="fas fa-lock"></i> 请先设定本周目标
                  </button>`
              }
            </div>

            <div class="wp-day-task-list" id="wpDayList-${day.dateKey}">
              ${day.memos.length === 0 ? '<div class="wp-day-empty"><i class="far fa-calendar-plus"></i> 暂无事项<small class="wp-drop-sub">支持拖拽其他日卡片至此改期</small></div>' : ''}
              ${day.memos.map(m => `
                <div class="wp-day-task-card ${m.completed ? 'completed' : ''} ${m.rolloverToId ? 'rolled-over' : ''}" data-memo-id="${m.id}" style="border-left-color: ${m.color || '#4361ee'};" draggable="${m.rolloverToId ? 'false' : 'true'}" ondragstart="onWeeklyCardDragStart(event, '${m.id}', '${day.dateKey}')" ondragend="onWeeklyCardDragEnd(event)" title="可拖拽至其他日期列改期">
                  <div class="wp-day-card-top">
                    <input type="checkbox" class="wp-day-checkbox" ${m.completed ? 'checked' : ''} ${m.rolloverToId ? 'disabled' : ''} onchange="toggleMemoCompleteFromBoard('${m.id}', this.checked)" title="标记完成状态">
                    <span class="wp-day-card-title ${m.completed ? 'completed' : ''}" onclick="openMemoModal('${m.id}')" title="点击查看编辑">${escapeHtml(m.title)}</span>
                  </div>
                  <div class="wp-card-tags">
                    <span class="wp-card-tag ${m.planKind === 'plan' ? 'wp-tag-plan' : 'wp-tag-memo'}">${m.planKind === 'plan' ? '周计划' : '日历'}</span>
                    ${renderMemoDeliveryCellPill(m)}
                    ${m.rolloverToId ? '<span class="wp-card-tag wp-tag-rollover">已顺延</span>' : ''}
                    ${m.rolloverFromId ? '<span class="wp-card-tag wp-tag-from-rollover">上周顺延</span>' : ''}
                  </div>
                  ${m.contentPreview ? `<div class="wp-day-card-content">${escapeHtml(m.contentPreview.slice(0, 50))}</div>` : ''}
                  <div class="wp-day-card-footer">
                    <span class="wp-day-card-due"><i class="far fa-clock"></i> ${formatMemoDue(m)}</span>
                    <div class="wp-card-actions">
                      <button type="button" class="wp-icon-btn" onclick="openMemoModal('${m.id}')" title="编辑详情"><i class="fas fa-edit"></i></button>
                      <button type="button" class="wp-icon-btn text-danger" onclick="deleteMemoFromBoard('${m.id}')" title="删除"><i class="fas fa-trash-alt"></i></button>
                    </div>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        `;
        }).join('')}
      </div>
    </div>
  `;

  if (state.highlightWeeklyMemoId) {
    const targetMemoId = state.highlightWeeklyMemoId;
    state.highlightWeeklyMemoId = null;
    window.requestAnimationFrame(() => {
      const card = workspaceBody.querySelector(`[data-memo-id="${targetMemoId}"]`);
      if (card) {
        card.classList.add('wp-memo-highlight');
        try { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) {}
        setTimeout(() => card.classList.remove('wp-memo-highlight'), 2600);
      }
    });
  }
}

let weeklyDraggedMemoId = null;
let weeklyDraggedSourceDate = null;

function onWeeklyCardDragStart(event, memoId, sourceDate) {
  weeklyDraggedMemoId = String(memoId);
  weeklyDraggedSourceDate = String(sourceDate);
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', weeklyDraggedMemoId);
  }
  event.currentTarget?.classList.add('is-dragging');
}

function onWeeklyCardDragEnd(event) {
  event.currentTarget?.classList.remove('is-dragging');
  document.querySelectorAll('.wp-day-column.is-drag-over').forEach((col) => col.classList.remove('is-drag-over'));
}

function onWeeklyColDragOver(event) {
  if (!weeklyDraggedMemoId) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  const col = event.currentTarget;
  if (col && col.dataset.dateKey !== weeklyDraggedSourceDate) {
    col.classList.add('is-drag-over');
  }
}

function onWeeklyColDragLeave(event) {
  const col = event.currentTarget;
  if (col && !col.contains(event.relatedTarget)) {
    col.classList.remove('is-drag-over');
  }
}

async function onWeeklyColDrop(event, targetDateKey) {
  event.preventDefault();
  const col = event.currentTarget;
  col?.classList.remove('is-drag-over');
  const memoId = weeklyDraggedMemoId || event.dataTransfer?.getData('text/plain');
  const sourceDate = weeklyDraggedSourceDate;
  weeklyDraggedMemoId = null;
  weeklyDraggedSourceDate = null;
  if (!memoId || !targetDateKey || targetDateKey === sourceDate) return;

  const memo = (state.weeklyMemos || []).find((m) => String(m.id) === String(memoId))
    || (state.memos || []).find((m) => String(m.id) === String(memoId));
  if (!memo) return;

  try {
    const newDueTime = rolloverDueTime(memo, targetDateKey);
    const res = await request(`/memos/${memoId}`, {
      method: 'PATCH',
      body: JSON.stringify({ date: targetDateKey, dueTime: newDueTime })
    });
    if (res && res.memo) {
      syncMemosLocally(res.memo);
    }
    showWeeklyFeedback(`已将「${memo.title}」拖拽改期至 ${targetDateKey}`);
    showGlobalToast(`✔ 已将「${memo.title}」改期至 ${targetDateKey}`, 'success');
  } catch (err) {
    renderWeeklyPlanPage();
    showGlobalToast(err.message || '拖拽改期失败', 'error');
  }
}

async function addPlanForSpecificDate(dateStr, inputElem) {
  const title = inputElem?.value?.trim();
  if (!title) return;

  const targetUserId = getWeeklyTargetUserId();
  const planColor = randomMemoColor(latestMemoColor());

  try {
    const res = await request('/memos', {
      method: 'POST',
      body: JSON.stringify({
        title,
        date: dateStr,
        ownerId: targetUserId,
        dueTime: `${dateStr}T18:00:00`,
        color: planColor,
        planKind: 'plan'
      })
    });

    if (res.memo) syncMemosLocally(res.memo);
    inputElem.value = '';
    showWeeklyFeedback(`计划「${title}」已排入 ${dateStr}（默认截止 18:00）`);
  } catch (err) {
    alert(`添加计划失败：${err.message}`);
  }
}

async function toggleMemoCompleteFromBoard(memoId, isCompleted) {
  const memo = (state.weeklyMemos || []).find((m) => String(m.id) === String(memoId))
    || (state.memos || []).find((m) => String(m.id) === String(memoId));
  if (isCompleted && memo && !canManageWorkspace() && !String(memo.actualDeliverable || '').trim()) {
    await openMemoModal(memoId);
    setTimeout(() => remindSelectDeliverable(), 80);
    showGlobalToast('请先在【成果交付】下拉框选择交付状态（如：已经邮件交付审核 / 已经微信发送审核）', 'info');
    return;
  }
  try {
    const res = await request(`/memos/${memoId}`, {
      method: 'PATCH',
      body: JSON.stringify({ completed: isCompleted })
    });
    if (res.memo) syncMemosLocally(res.memo);
    const status = memoDeliveryStatus(res.memo);
    showWeeklyFeedback(status === 'submitted' ? '成果已提交，等待管理员确认'
      : status === 'returned' ? '成果仍需修改后重新提交'
      : `事项已标记为 ${res.memo?.completed ? '已完成' : '未完成'}`);
  } catch (err) {
    renderWeeklyPlanPage();
    alert(`更新状态失败：${err.message}`);
  }
}

async function deleteMemoFromBoard(memoId) {
  const ok = await showAppConfirm('确定要删除该事项吗？', {
    title: '删除事项',
    icon: 'fas fa-trash-alt',
    confirmText: '删除',
    isDanger: true
  });
  if (!ok) return;
  try {
    await request(`/memos/${memoId}`, { method: 'DELETE' });
    removeMemosLocally(memoId);
    showWeeklyFeedback('已删除事项');
    showGlobalToast('事项已删除', 'success');
  } catch (err) {
    showGlobalToast(`删除失败：${err.message}`, 'error');
  }
}

function rolloverDueTime(memo, targetDate) {
  const d = new Date(memo.dueTime);
  return Number.isNaN(d.getTime())
    ? `${targetDate}T18:00:00`
    : `${targetDate}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
}

async function submitWeeklyRollover(memo, targetDate, reason) {
  const res = await request(`/memos/${memo.id}/rollover`, {
    method: 'POST',
    body: JSON.stringify({ targetDate, dueTime: rolloverDueTime(memo, targetDate), reason })
  });
  syncMemosLocally([res.original, res.memo]);
  return res;
}

async function rollOverMemoToNextWeek(memoId) {
  try {
    const memo = state.weeklyMemos.find(m => String(m.id) === String(memoId));
    if (!memo) return;
    const { nextMonday } = getWeekRange(state.weeklyPlanDate);
    const targetDate = dateKey(nextMonday);
    const reason = prompt('顺延原因（可留空）', '');
    if (reason === null) return;
    await submitWeeklyRollover(memo, targetDate, reason);
    showWeeklyFeedback(`计划「${memo.title}」已顺延到 ${targetDate}，原计划已保留`);
  } catch (err) {
    alert(`流转失败：${err.message}`);
  }
}

async function rollOverAllPendingToNextWeek() {
  const { monday, sunday, nextMonday } = getWeekRange(state.weeklyPlanDate);
  const monKey = dateKey(monday);
  const sunKey = dateKey(sunday);
  const targetDate = dateKey(nextMonday);

  const targetUserId = getWeeklyTargetUserId();
  const pending = state.weeklyMemos.filter(m =>
    Number(m.ownerId) === targetUserId && m.planKind === 'plan'
    && m.date >= monKey && m.date <= sunKey && !m.completed && !m.rolloverToId
    && m.dueTime && new Date(m.dueTime).getTime() < Date.now());

  if (pending.length === 0) {
    showWeeklyFeedback('没有需要顺延的逾期计划');
    return;
  }

  const ok = await showAppConfirm(`将 ${pending.length} 项逾期计划顺延至 ${targetDate}？原记录会保留供复盘。`, {
    title: '批量顺延逾期计划',
    icon: 'fas fa-calendar-plus',
    confirmText: '确认顺延'
  });
  if (!ok) return;
  const reason = prompt('批量顺延原因（可留空）', '');
  if (reason === null) return;

  let successCount = 0;
  let failedCount = 0;
  for (const memo of pending) {
    try {
      await submitWeeklyRollover(memo, targetDate, reason);
      successCount++;
    } catch (e) {
      failedCount++;
      console.error('Failed to rollover memo', memo.id, e);
    }
  }

  showWeeklyFeedback(`已顺延 ${successCount} 项到 ${targetDate}${failedCount ? `，失败 ${failedCount} 项，请刷新后重试` : ''}`,
    failedCount ? 'warning' : 'success');
}

function buildWeeklyReportMarkdown() {
  const { monday, sunday, nextMonday, nextSunday } = getWeekRange(state.weeklyPlanDate);
  const weekInfo = getWeekInfo(monday);
  const nextWeekInfo = getWeekInfo(nextMonday);
  const monKey = dateKey(monday);
  const sunKey = dateKey(sunday);
  const nextMonKey = dateKey(nextMonday);
  const nextSunKey = dateKey(nextSunday);

  const targetUserId = getWeeklyTargetUserId();
  const allCandidateMemos = (state.weeklyMemos && state.weeklyMemos.length)
    ? state.weeklyMemos
    : (state.memos || []);
  const allUserMemos = allCandidateMemos.filter(m => !targetUserId || Number(m.ownerId) === targetUserId);
  const thisWeekAll = allUserMemos.filter(m => m.date >= monKey && m.date <= sunKey);
  const thisWeekPlans = thisWeekAll.filter(m => m.planKind === 'plan');
  const thisWeekMemos = thisWeekPlans.length > 0 ? thisWeekPlans : thisWeekAll;
  const nextWeekMemos = allUserMemos.filter(m => m.date >= nextMonKey && m.date <= nextSunKey);

  const completed = thisWeekMemos.filter(m => m.completed);
  const rolledOver = thisWeekMemos.filter(m => !m.completed && m.rolloverToId);
  const pending = thisWeekMemos.filter(m => !m.completed && !m.rolloverToId);
  const planRate = thisWeekMemos.length
    ? `${Math.round((completed.length / thisWeekMemos.length) * 100)}%` : '—';
  const summary = { ...weeklySummaryFor(targetUserId, monKey),
    ...state.weeklySummaryDrafts[`${targetUserId}:${monKey}`] };
  const nextSummary = { ...weeklySummaryFor(targetUserId, nextMonKey),
    ...state.weeklySummaryDrafts[`${targetUserId}:${nextMonKey}`] };
  
  let targetUser = state.user;
  if (canManageWorkspace() && state.selectedUserId && state.selectedUserId !== 'all' && state.users) {
    targetUser = state.users.find(u => Number(u.id) === targetUserId) || state.user;
  }
  const userName = targetUser?.displayName || targetUser?.username || '研发工程师';

  let report = `【${userName} · ${weekInfo.year}年第${weekInfo.number}周研发周报】\n`;
  report += `--------------------------------------------------\n`;
  report += `一、本周目标与交付物\n`;
  report += `  目标：${summary.goals || '待补充'}\n  交付物：${summary.deliverables || '待补充'}\n`;
  report += `\n二、本周执行（计划完成率：${planRate}）\n`;
  if (thisWeekMemos.length === 0) {
    report += `  - 本周无计划项\n`;
  } else {
    completed.forEach((m, idx) => {
      const dStatus = memoDeliveryStatus(m);
      const outputStr = hasMemoActualDeliverable(m) ? ` → 交付：${m.actualDeliverable}` : '';
      const confirmStr = dStatus === 'confirmed' ? ' 〔✓ 成果已确认〕' : '';
      report += `  ${idx + 1}. [已完成] ${m.title} (${m.date})${outputStr}${confirmStr}\n`;
    });
    pending.forEach((m, idx) => {
      const dStatus = memoDeliveryStatus(m);
      if (dStatus === 'submitted') {
        const outputStr = hasMemoActualDeliverable(m) ? ` → 交付：${m.actualDeliverable}` : '';
        report += `  ${completed.length + idx + 1}. [已提交·待确认] ${m.title} (${m.date})${outputStr} 〔📦 待确认〕\n`;
      } else if (dStatus === 'returned') {
        const commentStr = m.reviewComment ? `（退回意见：${m.reviewComment}）` : '';
        report += `  ${completed.length + idx + 1}. [退回修改] ${m.title} (${m.date})${commentStr}\n`;
      } else {
        report += `  ${completed.length + idx + 1}. [待办/未完] ${m.title} (${m.date})\n`;
      }
    });
    rolledOver.forEach((m, idx) => {
      const successor = state.weeklyMemos.find(item => Number(item.id) === Number(m.rolloverToId));
      report += `  ${completed.length + pending.length + idx + 1}. [已顺延] ${m.title} (${m.date})${successor?.rolloverReason ? '，原因：' + successor.rolloverReason : ''}\n`;
    });
  }
  report += `  实际进展及偏差：${summary.actual || '待补充'}\n`;

  report += `\n三、下周重点计划（${nextWeekInfo.year}年第${nextWeekInfo.number}周 ${nextMonKey.slice(5)} - ${nextSunKey.slice(5)}）\n`;
  if (nextSummary.goals) report += `  目标：${nextSummary.goals}\n`;
  if (nextSummary.deliverables) report += `  交付物：${nextSummary.deliverables}\n`;
  if (nextWeekMemos.length === 0) {
    report += `  - 暂未录入下周计划\n`;
  } else {
    nextWeekMemos.forEach((m, idx) => {
      report += `  ${idx + 1}. [计划 ${m.date}] ${m.title}${m.contentPreview ? '（内容：' + m.contentPreview.replace(/\n/g, ' ') + (m.contentLength > m.contentPreview.length ? '…' : '') + '）' : ''}\n`;
    });
  }

  report += `\n四、风险与协同需求\n  ${summary.risks || '待确认'}\n`;
  return report;
}

function setupDialogBackdropClose(dialogId) {
  const dialog = $(dialogId);
  if (!dialog || dialog.dataset.backdropBound) return;
  dialog.dataset.backdropBound = 'true';
  dialog.addEventListener('click', (e) => {
    if (e.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const isInDialog = (
      rect.top <= e.clientY && e.clientY <= rect.top + rect.height &&
      rect.left <= e.clientX && e.clientX <= rect.left + rect.width
    );
    if (!isInDialog) {
      dialog.close();
    }
  });
}

async function copyTextToClipboard(text, targetElement = null) {
  // 1. 如果支持现代安全上下文 Clipboard API（HTTPS / localhost），优先调用
  if (window.isSecureContext && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      console.warn('Clipboard API 写入失败，转用兼容方案:', e);
    }
  }

  // 2. 如果目标 textarea 已在 DOM 中，直接选中文本执行 document.execCommand('copy')
  // 这样在 HTTP 环境（非 HTTPS 公网/局域网 IP）下，通过用户点击手势触发 100% 成功
  if (targetElement && typeof targetElement.select === 'function') {
    try {
      targetElement.focus();
      targetElement.select();
      targetElement.setSelectionRange(0, targetElement.value.length);
      const successful = document.execCommand('copy');
      if (successful) return true;
    } catch (e) {
      console.warn('Target element execCommand 复制失败:', e);
    }
  }

  // 3. 通用离屏临时 textarea 降级方案
  try {
    const helper = document.createElement('textarea');
    helper.value = text;
    helper.setAttribute('readonly', '');
    helper.style.position = 'fixed';
    helper.style.left = '-9999px';
    helper.style.top = '0';
    helper.style.opacity = '0';
    document.body.appendChild(helper);
    helper.focus();
    helper.select();
    helper.setSelectionRange(0, text.length);
    const successful = document.execCommand('copy');
    document.body.removeChild(helper);
    if (successful) return true;
  } catch (e) {
    console.warn('Fallback execCommand 复制失败:', e);
  }

  return false;
}

function copyWeeklyReportMarkdown() {
  finishEditorDraft('report');
  const dialog = $('wpReportDialog');
  const preview = $('wpReportPreview');
  if (!dialog || !preview) return;
  setupDialogBackdropClose('wpReportDialog');
  preview.value = buildWeeklyReportMarkdown();
  const targetUserId = getWeeklyTargetUserId();
  const monKey = dateKey(getWeekRange(state.weeklyPlanDate).monday);
  startEditorDraft('report', `${targetUserId}:${monKey}`, targetUserId,
    () => ({ content: preview.value }), values => { preview.value = values.content; });
  dialog.showModal();
  preview.focus();
}

async function confirmCopyWeeklyReport() {
  const preview = $('wpReportPreview');
  const report = preview?.value || '';
  const btn = $('wpConfirmCopyBtn');
  const originalHtml = btn ? btn.innerHTML : '<i class="fas fa-copy"></i> 复制周报';

  const ok = await copyTextToClipboard(report, preview);
  if (ok) {
    if (btn) {
      btn.innerHTML = '<i class="fas fa-check"></i> 已复制到剪贴板';
      btn.classList.remove('btn-primary');
      btn.classList.add('btn-success');
    }
    showWeeklyFeedback('✔ 周报已成功复制到剪贴板，可直接粘贴提交！');
    setTimeout(() => {
      $('wpReportDialog')?.close();
      if (btn) {
        btn.innerHTML = originalHtml;
        btn.classList.remove('btn-success');
        btn.classList.add('btn-primary');
      }
    }, 600);
  } else {
    // 降级兜底方案：全选框内文本，让用户直接按 Ctrl+C / ⌘+C 即可复制
    if (preview) {
      preview.focus();
      preview.select();
      preview.setSelectionRange(0, report.length);
    }
    showWeeklyFeedback('已全选周报内容，请按 Ctrl+C 快速复制', 'warning');
  }
}

function renderTeamWeeklyPlanView(container, monKey, sunKey) {
  const users = state.users || [];
  // 全员看板展示本周全部工作记录：周计划 + 普通日历事项。
  // 具体来源在事项 pill 内用小标签区分，避免把普通日历记录误认为周计划。
  const thisWeekMemos = state.weeklyMemos.filter(m =>
    m.date >= monKey && m.date <= sunKey);
  const thisWeekPlans = thisWeekMemos.filter(m => m.planKind === 'plan');
  const thisWeekCalendarMemos = thisWeekMemos.filter(m => m.planKind !== 'plan');

  // 生成头像颜色（按用户 ID 确定性取色）
  const avatarColors = ['#4361ee','#7c3aed','#0891b2','#059669','#d97706','#dc2626','#db2777','#0284c7'];
  function getAvatarColor(uid) { return avatarColors[Number(uid) % avatarColors.length]; }
  function getInitials(u) {
    const name = u.displayName || u.username || '?';
    return name.slice(0, 2);
  }

  const nowMs = Date.now();
  const maxVisiblePills = 5;
  const memberCards = users.map(u => {
    const uMemos = thisWeekMemos.filter(m => Number(m.ownerId) === Number(u.id));
    const summary = weeklySummaryFor(u.id, monKey);
    const done = uMemos.filter(m => m.completed).length;
    const overdueCount = uMemos.filter(m => !m.completed && !m.rolloverToId
      && m.dueTime && new Date(m.dueTime).getTime() < nowMs).length;
    const total = uMemos.length;
    const pendingCount = total - done;
    const pct = total ? Math.round((done / total) * 100) : 0;
    const hasGoal = Boolean(summary.goals?.trim());
    const isIdleAdmin = u.role === 'admin' && !hasGoal && total === 0;
    const statusClass = isIdleAdmin
      ? 'idle-admin'
      : (!hasGoal ? 'no-goal' : overdueCount ? 'has-overdue' : done === total && total > 0 ? 'all-done' : 'in-progress');
    const statusLabel = isIdleAdmin
      ? '管理视角'
      : (!hasGoal ? '未设目标' : overdueCount ? `${overdueCount} 项逾期` : done === total && total > 0 ? '全部完成' : '进行中');
    const statusIcon = isIdleAdmin
      ? 'fa-user-shield'
      : (!hasGoal ? 'fa-minus-circle' : overdueCount ? 'fa-exclamation-circle' : done === total && total > 0 ? 'fa-check-circle' : 'fa-spinner');
    const sortRank = statusClass === 'has-overdue' ? 0
      : statusClass === 'in-progress' ? 1
      : statusClass === 'all-done' ? 2
      : (total > 0 ? 3 : (isIdleAdmin ? 5 : 4));

    const sortedMemos = [...uMemos].sort((a, b) => {
      const rankOf = (m) => {
        if (m.completed) return 3;
        if (m.rolloverToId) return 2;
        if (m.dueTime && new Date(m.dueTime).getTime() < nowMs) return 0;
        return 1;
      };
      return rankOf(a) - rankOf(b) || String(a.date || '').localeCompare(String(b.date || ''));
    });

    return {
      u, summary, done, overdueCount, total, pendingCount, pct,
      hasGoal, isIdleAdmin, statusClass, statusLabel, statusIcon, sortRank, sortedMemos
    };
  }).sort((a, b) => (
    a.sortRank - b.sortRank
    || b.overdueCount - a.overdueCount
    || b.pendingCount - a.pendingCount
    || b.total - a.total
    || String(a.u.displayName || a.u.username || '').localeCompare(String(b.u.displayName || b.u.username || ''), 'zh-CN')
  ));

  container.innerHTML = `
    <div class="wp-team-header">
      <div class="wp-team-header-left">
        <i class="fas fa-users-cog"></i>
        <div>
          <h3>团队本周执行看板</h3>
          <span>${monKey} — ${sunKey}</span>
        </div>
      </div>
      <div class="wp-team-header-stats">
        <div class="wp-team-hstat">
          <span>${users.length}</span>
          <small>成员</small>
        </div>
        <div class="wp-team-hstat">
          <span>${thisWeekMemos.length}</span>
          <small>事项总数</small>
        </div>
        <div class="wp-team-hstat">
          <span>${thisWeekPlans.length}</span>
          <small>周计划</small>
        </div>
        <div class="wp-team-hstat">
          <span>${thisWeekCalendarMemos.length}</span>
          <small>日历</small>
        </div>
        <div class="wp-team-hstat">
          <span>${thisWeekMemos.filter(m => m.completed).length}</span>
          <small>已完成</small>
        </div>
      </div>
    </div>
    <div class="wp-team-grid">
      ${memberCards.map(({ u, summary, done, total, pct, hasGoal, isIdleAdmin, statusClass, statusLabel, statusIcon, sortedMemos }) => {
        const color = getAvatarColor(u.id);
        const visibleMemos = sortedMemos.slice(0, maxVisiblePills);
        const hiddenCount = Math.max(0, sortedMemos.length - visibleMemos.length);

        return `
          <div class="wp-team-card wp-team-status-${statusClass}" data-user-id="${u.id}" tabindex="0" role="button" aria-label="查看 ${escapeHtml(u.displayName || u.username)} 的周计划" title="点击查看 ${escapeHtml(u.displayName || u.username)} 的完整周计划">
            <div class="wp-team-card-head">
              <div class="wp-team-avatar" style="background:${color}" ${userAvatarAttributes(u)}>${getInitials(u)}</div>
              <div class="wp-team-user-info">
                <strong>${escapeHtml(u.displayName || u.username)}</strong>
                <span>${escapeHtml([u.departmentName, u.jobTitle || '工程师'].filter(Boolean).join(' · '))}</span>
              </div>
              <div class="wp-team-status-badge wp-team-status-${statusClass}">
                <i class="fas ${statusIcon}"></i> ${statusLabel}
              </div>
              <span class="wp-team-card-arrow" aria-hidden="true"><i class="fas fa-chevron-right"></i></span>
            </div>

            ${hasGoal ? `
            <div class="wp-team-goals-row">
              <div class="wp-team-goal-item">
                <span class="wp-team-goal-label"><i class="fas fa-flag"></i> 目标</span>
                <span class="wp-team-goal-val">${escapeHtml((summary.goals || '').split('\n')[0])}</span>
              </div>
              ${summary.deliverables ? `
              <div class="wp-team-goal-item">
                <span class="wp-team-goal-label"><i class="fas fa-box"></i> 交付</span>
                <span class="wp-team-goal-val">${escapeHtml(summary.deliverables.split('\n')[0])}</span>
              </div>` : ''}
            </div>` : (isIdleAdmin
              ? `<div class="wp-team-no-goal is-idle-admin">管理全局看板 · 本周未排个人目标</div>`
              : `<div class="wp-team-no-goal"><i class="fas fa-exclamation-triangle"></i> 本周暂未设定目标</div>`)}

            <div class="wp-team-progress-row">
              <div class="wp-team-progress-bar">
                <div class="wp-team-progress-fill" style="width:${pct}%;background:${color}"></div>
              </div>
              <span class="wp-team-progress-label">${done}/${total} 完成 ${pct}%</span>
            </div>

            <div class="wp-team-task-pills">
              ${total === 0
                ? `<span class="wp-team-no-tasks">${isIdleAdmin ? '点击可切换查看个人周计划' : '本周暂无事项'}</span>`
                : visibleMemos.map(m => {
                    const cls = m.completed ? 'done' : m.rolloverToId ? 'rolled' : !m.completed && m.dueTime && new Date(m.dueTime).getTime() < nowMs ? 'overdue' : 'open';
                    const icon = m.completed ? 'fa-check' : m.rolloverToId ? 'fa-share' : cls === 'overdue' ? 'fa-exclamation' : 'fa-circle';
                    const kind = m.planKind === 'plan' ? 'plan' : 'calendar';
                    const kindLabel = kind === 'plan' ? '周计划' : '日历';
                    return `<span class="wp-team-pill wp-team-pill-${cls}" data-memo-id="${m.id}" data-user-id="${u.id}" title="${escapeHtml(m.title)} · ${kindLabel} · ${m.date}（点击进入并定位）">
                      <span class="wp-team-kind-tag wp-team-kind-${kind}">${kindLabel}</span>
                      <i class="fas ${icon}"></i>
                      <span class="wp-team-pill-title">${escapeHtml(m.title.length > 22 ? m.title.slice(0, 22) + '…' : m.title)}</span>
                    </span>`;
                  }).join('') + (hiddenCount > 0 ? `<span class="wp-team-more-pill">+${hiddenCount} 项更多 · 查看全部</span>` : '')
              }
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;

  container.querySelectorAll('.wp-team-card').forEach(card => {
    card.addEventListener('click', (event) => {
      const pill = event.target.closest('.wp-team-pill');
      const userId = Number(card.dataset.userId);
      if (!userId) return;
      state.weeklyTargetUserId = userId;
      state.weeklyPlanView = 'personal';
      if (pill && pill.dataset.memoId) {
        state.highlightWeeklyMemoId = Number(pill.dataset.memoId);
      } else {
        state.highlightWeeklyMemoId = null;
      }
      renderWeeklyPlanPage();
    });
    card.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        const userId = Number(card.dataset.userId);
        if (!userId) return;
        state.weeklyTargetUserId = userId;
        state.weeklyPlanView = 'personal';
        state.highlightWeeklyMemoId = null;
        renderWeeklyPlanPage();
      }
    });
  });
}


window.openWeeklyPlanPage = openWeeklyPlanPage;
window.closeWeeklyPlanPage = closeWeeklyPlanPage;
window.shiftWeeklyPlanWeek = shiftWeeklyPlanWeek;
window.setWeeklyPlanToCurrentWeek = setWeeklyPlanToCurrentWeek;
window.switchWeeklyPlanView = switchWeeklyPlanView;
window.rollOverMemoToNextWeek = rollOverMemoToNextWeek;
window.rollOverAllPendingToNextWeek = rollOverAllPendingToNextWeek;
window.addPlanForSpecificDate = addPlanForSpecificDate;
window.toggleMemoCompleteFromBoard = toggleMemoCompleteFromBoard;
window.deleteMemoFromBoard = deleteMemoFromBoard;
window.copyWeeklyReportMarkdown = copyWeeklyReportMarkdown;
window.confirmCopyWeeklyReport = confirmCopyWeeklyReport;
window.saveWeeklySummary = saveWeeklySummaryFromDialog;
window.openWeeklySummaryDialog = openWeeklySummaryDialog;
window.saveWeeklySummaryFromDialog = saveWeeklySummaryFromDialog;
window.selectWeeklyMobileDay = selectWeeklyMobileDay;
window.loadWeeklyPlanData = loadWeeklyPlanData;
window.setWeeklyTargetUserId = setWeeklyTargetUserId;
window.viewMyWeeklyPlan = viewMyWeeklyPlan;

function getCountdown(memo) {
  if (!memo.dueTime || memo.completed) return '';
  const dueDate = new Date(memo.dueTime);
  const now = new Date();
  const daysDiff = Math.ceil((dueDate - now) / (1000 * 60 * 60 * 24));
  if (daysDiff < 0) return `<span class="countdown danger">已过期 ${Math.abs(daysDiff)} 天</span>`;
  if (daysDiff === 0) return '<span class="countdown danger">今天到期</span>';
  if (daysDiff <= 3) return `<span class="countdown warning">${daysDiff} 天后到期</span>`;
  return `<span class="countdown success">${daysDiff} 天后到期</span>`;
}

function getMemoReactions(memoId) {
  try {
    const raw = localStorage.getItem(`memo_reactions_${memoId}`);
    return raw ? JSON.parse(raw) : { isRead: false, isLiked: false };
  } catch (e) {
    return { isRead: false, isLiked: false };
  }
}

function setMemoReactions(memoId, reactions) {
  try {
    localStorage.setItem(`memo_reactions_${memoId}`, JSON.stringify(reactions));
  } catch (e) {}
}

function createTaskItem(memo) {
  let dueDateText = '无截止时间';
  if (memo.dueTime) {
    const d = new Date(memo.dueTime);
    if (!Number.isNaN(d.getTime())) {
      dueDateText = `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }
  }
  const content = String(memo.contentPreview ?? memo.content ?? '');
  const contentPreview = content
    ? `${content.replace(new RegExp('[#*`]', 'g'), '').slice(0, 60)}${Number(memo.contentLength || content.length) > 60 ? '...' : ''}`
    : '无内容';
  const dStatus = memoDeliveryStatus(memo);
  const itemColor = memo.completed ? '#94a3b8' : (memo.color || '#4361ee');
  let statusBadge = memo.completed
    ? '<span class="task-status-pill completed"><i class="fas fa-check-circle"></i> 已完成</span>'
    : '<span class="task-status-pill pending"><i class="fas fa-clock"></i> 进行中</span>';
  if (dStatus === 'submitted') {
    statusBadge = '<span class="task-status-pill submitted"><i class="fas fa-box-open"></i> 已提交·待确认</span>';
  } else if (dStatus === 'returned') {
    statusBadge = '<span class="task-status-pill returned"><i class="fas fa-undo-alt"></i> 退回修改</span>';
  } else if (dStatus === 'confirmed') {
    statusBadge = '<span class="task-status-pill completed"><i class="fas fa-check-circle"></i> 成果已确认</span>';
  }

  const deliveryMetaHtml = hasMemoActualDeliverable(memo) ? `
    <div class="task-delivery-meta">
      <span class="tdm-chip tdm-actual">📦 成果交付：${escapeHtml(memo.actualDeliverable)}</span>
    </div>
  ` : '';

  const isReviewed = Boolean(memo.isReviewed || getMemoReactions(memo.id).isRead);
  const isLiked = Boolean(memo.isLiked || getMemoReactions(memo.id).isLiked);
  const stampsHtml = `
    ${isReviewed ? '<span class="task-stamp read" title="管理员已审阅"><i class="fas fa-check-double"></i> 已阅</span>' : ''}
    ${isLiked ? '<span class="task-stamp like" title="管理员点赞"><i class="fas fa-thumbs-up"></i> +1</span>' : ''}
  `;

  const isAdmin = canManageWorkspace();
  const reactActionsHtml = isAdmin ? `
    <button class="task-btn task-btn-react ${isReviewed ? 'active' : ''}" data-action="toggle-read" data-id="${memo.id}" title="管理员审阅并盖章已阅，将实时通知员工">
      <i class="fas fa-check-double"></i> ${isReviewed ? '已阅' : '审阅'}
    </button>
    <button class="task-btn task-btn-react ${isLiked ? 'active' : ''}" data-action="toggle-like" data-id="${memo.id}" title="管理员点赞，将实时通知员工">
      <i class="fas fa-thumbs-up"></i> ${isLiked ? '已赞' : '点赞'}
    </button>
  ` : '';

  return `
    <div class="task-item ${memo.completed ? 'completed' : ''}" style="border-left-color:${itemColor}">
      <div class="task-header">
        <div class="task-title ${memo.completed ? 'completed' : ''}" data-memo-id="${memo.id}" style="cursor:pointer;" title="点击编辑备忘录">
          <span class="task-title-text">${escapeHtml(memoFullTitle(memo))}</span>
          ${statusBadge}
          ${stampsHtml}
        </div>
        <div class="task-color" style="background-color:${itemColor}"></div>
      </div>
      <div class="task-due">
        <i class="far fa-clock"></i> <span class="task-time-exact">${dueDateText}</span> ${getCountdown(memo)}
      </div>
      ${deliveryMetaHtml}
      <div class="task-content">${escapeHtml(contentPreview)}</div>
      <div class="task-actions">
        <button class="task-btn task-btn-complete" data-id="${memo.id}">
          ${memo.completed ? '<i class="fas fa-undo"></i> 标记为未完成' : (!isAdmin ? '<i class="fas fa-paper-plane"></i> 选择成果交付' : '<i class="fas fa-check"></i> 标记为完成')}
        </button>
        ${!memo.completed ? `
        <button class="task-btn task-btn-carryover" data-id="${memo.id}" title="复制结转此事项至下一天日历格子">
          <i class="fas fa-arrow-right"></i> 转到下一天
        </button>` : ''}
        ${reactActionsHtml}
        <button class="task-btn task-btn-edit" data-id="${memo.id}">
          <i class="fas fa-edit"></i> 编辑
        </button>
        <button class="task-btn task-btn-delete" data-id="${memo.id}">
          <i class="fas fa-trash"></i> 删除
        </button>
      </div>
    </div>
  `;
}


function loadDailyDetailMemos(date) {
  const key = dateKey(date);
  const list = $('dailyDetailList');
  const filterBar = $('dailyDetailFilterBar');
  if (!list) return;
  const allDayMemos = sortCalendarDayMemos(getVisibleGridMemos().filter((memo) => memo.date === key));
  const pendingCount = allDayMemos.filter((m) => !m.completed).length;
  const submittedCount = allDayMemos.filter((m) => !m.completed && memoDeliveryStatus(m) === 'submitted').length;
  const doneCount = allDayMemos.filter((m) => m.completed).length;

  const curFilter = state.dailyDetailFilter || 'all';
  if (filterBar) {
    const tabs = [
      { key: 'all', label: '全部', count: allDayMemos.length },
      { key: 'pending', label: '待办', count: pendingCount },
      ...(submittedCount > 0 || curFilter === 'submitted' ? [{ key: 'submitted', label: '待验收', count: submittedCount }] : []),
      { key: 'completed', label: '已完成', count: doneCount }
    ];
    filterBar.innerHTML = tabs.map((t) => `
      <button type="button" class="daily-filter-pill ${curFilter === t.key ? 'active' : ''}" data-daily-filter="${t.key}">
        <span>${t.label}</span> <span>${t.count}</span>
      </button>
    `).join('');
  }

  const filtered = allDayMemos.filter((m) => {
    if (curFilter === 'pending') return !m.completed;
    if (curFilter === 'submitted') return !m.completed && memoDeliveryStatus(m) === 'submitted';
    if (curFilter === 'completed') return Boolean(m.completed);
    return true;
  });

  list.innerHTML = filtered.length
    ? filtered.map(createTaskItem).join('')
    : `<div class="empty-state"><i class="fas fa-clipboard"></i><p>${allDayMemos.length ? '当前筛选状态下暂无事项' : '这一天还没有事项，在上方输入标题回车即可秒级创建'}</p></div>`;
}

async function quickAddMemo() {
  const input = $('quickMemoTitle');
  const btn = $('quickAddMemo');
  const title = (input?.value || '').trim();
  if (!title) {
    input?.focus();
    return;
  }
  const targetDate = state.dailyDetailDate instanceof Date ? state.dailyDetailDate : new Date();
  const key = dateKey(targetDate);
  const targetOwnerId = (canManageWorkspace() && state.selectedUserId !== 'all')
    ? Number(state.selectedUserId)
    : Number(state.user?.id);
  const targetOwner = state.users.find((u) => Number(u.id) === targetOwnerId);

  if (btn) btn.disabled = true;
  try {
    const data = await request('/memos', {
      method: 'POST',
      body: JSON.stringify({
        ownerId: targetOwnerId,
        date: key,
        title,
        content: '',
        color: randomMemoColor(latestMemoColor()),
        dueTime: `${key}T18:00`
      })
    });
    if (input) input.value = '';
    if (data?.memo) {
      await syncMemoMutationOrReload({ memo: data.memo });
    } else {
      await loadMemos({ force: true });
    }
    loadDailyDetailMemos(targetDate);
    const ownerHint = (targetOwner && Number(targetOwner.id) !== Number(state.user?.id))
      ? `（已分配给 ${targetOwner.displayName}）`
      : '';
    showGlobalToast(`已添加事项${ownerHint}`, 'success');
    input?.focus();
  } catch (error) {
    showGlobalToast(`快速添加失败：${error.message || '请稍后重试'}`, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

function openDetailedMemoFromDaily() {
  const draftTitle = $('quickMemoTitle')?.value || '';
  closeDailyDetailModal();
  openMemoModal(null, state.dailyDetailDate, {
    title: draftTitle,
    fromQuickAdd: Boolean(draftTitle.trim())
  });
}

const functionsSections = {
  taskPublish: { title: '任务发布', description: '填写工作内容，选择接收人，直接下发当日任务。' },
  dataManagement: { title: '数据与报表', description: '按月份与人员导出 Excel 报表，或备份恢复 JSON 记录。' },
  userManagement: { title: '人员管理', description: '查看团队编制、添加新成员，点击编辑可修改岗位、部门或重置密码。' },
  opsMonitor: { title: '运维监控', description: '实时查看服务器运行指标、数据库规模与磁盘容量。' },
  reminderSettings: { title: '提醒与账号设置', description: '管理浏览器到期通知偏好、个人头像与登录密码安全。' }
};
const functionsVisitedTabs = new Set();
const functionsTabScroll = new Map();
let editingManagedUserId = null;
let userManageSearchQuery = '';

function syncSettingsAccountPanel() {
  if (!state.user) return;
  if ($('settingsAccountName')) {
    $('settingsAccountName').textContent = `${state.user.displayName || state.user.username}（账号：${state.user.username}）`;
  }
  if ($('settingsAccountRoleDept')) {
    $('settingsAccountRoleDept').textContent = displayUserRoleDept(state.user);
  }
  if ($('selfOldPassword')) $('selfOldPassword').value = '';
  if ($('selfNewPassword')) $('selfNewPassword').value = '';
  setOperationFeedback('selfPasswordFeedback', '');
}

function openFunctionsModal(tab = 'taskPublish') {
  if (!state.user) return;
  const isManager = canManageWorkspace();
  const targetTab = (!isManager && tab !== 'reminderSettings') ? 'reminderSettings' : tab;
  functionsVisitedTabs.clear();
  functionsTabScroll.clear();
  editingManagedUserId = null;
  setOperationFeedback('taskPublishFeedback', '');
  setOperationFeedback('addUserFeedback', '');
  if ($('addUserPanel')) $('addUserPanel').hidden = true;
  syncReminderSettingsForm();
  syncSettingsAccountPanel();
  if ($('functionsReminderSaveStatus')) $('functionsReminderSaveStatus').textContent = '变更自动保存';
  setActiveTab(targetTab);
  showDialog('functionsModal', 'closeFunctionsModal');
  revealActiveFunctionsTab();
}

function closeFunctionsModal() {
  hideDialog('functionsModal');
}

function revealActiveFunctionsTab() {
  const modal = $('functionsModal');
  const active = modal?.querySelector('.tab.active');
  if (!active) return;
  const isManager = canManageWorkspace();
  modal.dataset.singleTab = String(!isManager);
  const section = active.dataset.tab;
  const info = functionsSections[section];
  if ($('functionsModalTitle')) {
    $('functionsModalTitle').innerHTML = isManager
      ? '<i class="fas fa-sliders-h"></i> 系统设置与管理'
      : '<i class="fas fa-user-cog"></i> 个人设置';
  }
  $('functionsSectionTitle').textContent = info.title;
  $('functionsSectionDescription').textContent = info.description;
  $('functionsSectionBadge').hidden = section !== 'reminderSettings';
  if ($('refreshOpsStatus')) {
    $('refreshOpsStatus').hidden = !(section === 'opsMonitor' && state.user?.role === 'admin');
  }
  const select = $('functionsSectionSelect');
  if (select) {
    select.value = section;
    ['taskPublish', 'dataManagement', 'userManagement', 'opsMonitor'].forEach((val) => {
      const opt = select.querySelector(`[value="${val}"]`);
      if (!opt) return;
      const allowed = val === 'opsMonitor' ? state.user?.role === 'admin' : isManager;
      opt.hidden = opt.disabled = !allowed;
    });
  }
  const footer = $('functionsWorkspaceFooter');
  if (footer) {
    footer.hidden = section !== 'taskPublish';
  }
  modal.querySelectorAll('[data-functions-actions]').forEach((group) => {
    group.hidden = group.dataset.functionsActions !== section;
  });
  if ($('exportExcel')) $('exportExcel').hidden = state.user?.role !== 'admin';
  modal.dataset.section = section;
}

function setActiveTab(tabName) {
  if (!state.user) return;
  if (!functionsSections[tabName]) return;
  if (!canManageWorkspace() && tabName !== 'reminderSettings') return;
  if (tabName === 'opsMonitor' && state.user?.role !== 'admin') return;
  const modal = $('functionsModal');
  const scroll = $('functionsWorkspaceScroll');
  if (modal.classList.contains('active')) functionsTabScroll.set(modal.dataset.section, scroll.scrollTop);
  const firstVisit = !functionsVisitedTabs.has(tabName);
  modal.querySelectorAll('.tab').forEach((tab) => {
    const selected = tab.dataset.tab === tabName;
    tab.classList.toggle('active', selected);
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
  });
  modal.querySelectorAll('.tab-content').forEach((panel) => {
    panel.classList.remove('active');
    panel.hidden = panel.id !== `${tabName}Tab`;
  });
  const content = $(`${tabName}Tab`);
  if (content) content.classList.add('active');
  if (tabName === 'reminderSettings') {
    syncReminderSettingsForm();
    syncSettingsAccountPanel();
  }
  if (tabName === 'dataManagement') {
    updateStats();
    renderExcelExportPanel({ preserveDraft: !firstVisit });
  }
  if (tabName === 'userManagement' && firstVisit) renderUserManagement();
  if (tabName === 'opsMonitor' && !state.opsStatus) refreshOpsStatus();
  if (tabName === 'taskPublish') {
    if (!$('taskStartDate').value) {
      $('taskStartDate').value = dateKey(new Date());
      state.selectedTaskColor = randomMemoColor(latestMemoColor());
    }
    renderTaskAssignees();
    renderColorOptions(state.selectedTaskColor, 'task');
  }
  functionsVisitedTabs.add(tabName);
  revealActiveFunctionsTab();
  scroll.scrollTop = functionsTabScroll.get(tabName) || 0;
}

async function publishTask() {
  if (!canManageWorkspace() || state.taskPublishBusy) return;
  const title = $('taskTitle').value.trim();
  const expectedDeliverable = $('taskExpectedDeliverable')?.value.trim() || '';
  const targetDate = $('taskStartDate').value;
  const taskDueTime = $('taskDueTime').value;
  const assigneeIds = selectedTaskAssigneeIds();

  if (!title || !targetDate) {
    alert('请填写任务标题和任务日期');
    return;
  }

  if (!assigneeIds.length) {
    alert('请选择至少一个接收人');
    return;
  }

  if (!taskDueTime) {
    alert('请设置截止时间后再发布');
    $('taskDueTime').focus();
    return;
  }

  const [year, month, day] = targetDate.split('-').map(Number);
  const parsedDate = new Date(year, month - 1, day);
  if (dateKey(parsedDate) !== targetDate) {
    setOperationFeedback('taskPublishFeedback', '任务日期无效，请重新选择');
    return;
  }
  const tasks = [];
  const content = $('taskDescription').value;
  for (const ownerId of assigneeIds) {
    tasks.push({
      ownerId,
      date: targetDate,
      dueTime: `${targetDate}T${taskDueTime}`
    });
  }
  const ok = await showAppConfirm(`将向 ${assigneeIds.length} 人发布 ${targetDate} 的任务，共创建 ${tasks.length} 条记录。确认继续？`, {
    title: '批量发布任务',
    icon: 'fas fa-paper-plane',
    confirmText: '确认发布'
  });
  if (!ok) return;
  const button = $('publishTask');
  const originalLabel = button.innerHTML;
  state.taskPublishBusy = true;
  button.disabled = true;
  button.textContent = '发布中…';
  setOperationFeedback('taskPublishFeedback', '');
  try {
    const results = await runWithConcurrency(tasks, 4, async (task) => {
      try {
        const data = await request('/memos', {
          method: 'POST',
          body: JSON.stringify({
            ownerId: task.ownerId,
            date: task.date,
            title,
            content,
            color: state.selectedTaskColor,
            dueTime: task.dueTime,
            expectedDeliverable
          })
        });
        return data.memo ? { task, memo: data.memo } : { task, error: '服务器未返回新任务' };
      } catch (error) {
        return { task, error: error.message || '请求失败' };
      }
    });
    const saved = results.map((result) => result.memo).filter(Boolean);
    const failed = results.filter((result) => result.error);
    if (saved.length) await syncMemoMutationOrReload({ memos: saved });
    if (failed.length) {
      const details = failed.map(({ task, error }) => {
        const owner = state.users.find((user) => Number(user.id) === Number(task.ownerId));
        return `${task.date} / ${owner?.displayName || task.ownerId}：${error}`;
      });
      setOperationFeedback('taskPublishFeedback', `已发布 ${saved.length} 条，失败 ${failed.length} 条。成功项不会自动回滚，请只补发失败项：\n${details.join('\n')}`);
      return;
    }
    if ($('taskExpectedDeliverable')) $('taskExpectedDeliverable').value = '';
    closeFunctionsModal();
    alert(`已向 ${assigneeIds.length} 人发布 ${saved.length} 条任务`);
  } catch (error) {
    setOperationFeedback('taskPublishFeedback', `发布状态未能完整确认：${error.message}。请先核对日历记录，避免重复发布。`);
  } finally {
    state.taskPublishBusy = false;
    button.disabled = false;
    button.innerHTML = originalLabel;
  }
}

function updateRecentTasks() {
  const list = $('recentTasksList');
  if (!list) return;
  const memos = [...getVisibleMemos()]
    .sort((a, b) => new Date(b.updatedAt || b.date) - new Date(a.updatedAt || a.date))
    .slice(0, 10);
  list.innerHTML = memos.length
    ? memos.map(createTaskItem).join('')
    : '<div class="empty-state"><i class="fas fa-clipboard-list"></i><p>暂无任务，点击日历上的日期添加新任务</p></div>';
}

function renderUserManagement() {
  const list = $('userManagementList');
  if (!list) return;
  const newUserJobSelect = $('newUserJob');
  if (newUserJobSelect && !newUserJobSelect.options.length) {
    newUserJobSelect.innerHTML = jobTitles.map((title) => optionHtml(title, title, jobTitles[0])).join('');
  }

  let allUsers = [...state.users];
  if (state.user && !allUsers.some((user) => Number(user.id) === Number(state.user?.id))) {
    allUsers = [state.user, ...allUsers];
  }

  const kw = userManageSearchQuery.trim().toLowerCase();
  const filteredUsers = kw
    ? allUsers.filter((u) => [u.displayName, u.username, displayUserRole(u), u.departmentName]
        .some((val) => String(val || '').toLowerCase().includes(kw)))
    : allUsers;

  if ($('userManageCountBadge')) {
    $('userManageCountBadge').textContent = kw
      ? `${filteredUsers.length} / ${allUsers.length} 人`
      : `${allUsers.length} 人`;
  }

  const canEditRoleDepartment = state.user?.role === 'admin';
  const avatarColors = ['#4361ee','#7c3aed','#0891b2','#059669','#d97706','#dc2626','#db2777','#0284c7'];

  list.innerHTML = filteredUsers.length
    ? filteredUsers.map((user) => {
      const isCurrentUser = Number(user.id) === Number(state.user?.id);
      const canEditPassword = canEditRoleDepartment || isCurrentUser;
      const isEditing = Number(editingManagedUserId) === Number(user.id);
      const color = avatarColors[Number(user.id || 0) % avatarColors.length];
      const initials = (user.displayName || user.username || '?').slice(0, 2);
      const showAccount = user.username && user.username !== user.displayName;

      return `
      <div class="task-item user-management-item ${isEditing ? 'is-editing' : ''}" data-user-id="${user.id}">
        <div class="user-row-summary">
          <div class="user-row-avatar" style="background:${color}" ${userAvatarAttributes(user)}>${escapeHtml(initials)}</div>
          <div class="user-row-identity">
            <span class="user-row-name">${escapeHtml(user.displayName || user.username)}</span>
            ${showAccount ? `<span class="user-row-account">@${escapeHtml(user.username)}</span>` : ''}
            ${isCurrentUser ? '<span class="user-management-current">当前登录</span>' : ''}
          </div>
          <div class="user-row-badges">
            <span class="user-role-chip">${escapeHtml(displayUserRole(user))}</span>
            <span class="user-dept-chip">${escapeHtml(user.departmentName || '结构组')}</span>
          </div>
          <div class="user-row-btns">
            <button class="user-toggle-edit-btn" data-user-id="${user.id}" type="button">
              <i class="fas ${isEditing ? 'fa-chevron-up' : 'fa-pen'}"></i> ${isEditing ? '收起' : '编辑'}
            </button>
            <button class="user-delete-btn user-icon-delete-btn" data-user-id="${user.id}" type="button" title="${isCurrentUser || user.role === 'admin' ? '管理员或当前登录账号不可删除' : '删除该成员'}" aria-label="删除 ${escapeHtml(user.displayName)}" ${isCurrentUser || user.role === 'admin' ? 'disabled' : ''}>
              <i class="fas fa-trash-alt"></i>
            </button>
          </div>
        </div>
        ${isEditing ? `
        <form class="user-row-drawer" autocomplete="off" onsubmit="return false">
          <div class="user-edit-grid user-edit-grid-compact">
            <label>
              <span>显示姓名</span>
              <input class="user-edit-display-name" data-user-id="${user.id}" value="${escapeHtml(user.displayName || user.username || '')}" maxlength="32" ${canEditRoleDepartment ? '' : 'disabled'}>
            </label>
            <label>
              <span>岗位名称</span>
              ${user.role === 'admin'
                ? `<input class="user-edit-job" data-user-id="${user.id}" value="${escapeHtml(user.jobTitle || '经理')}" disabled>`
                : `<select class="user-edit-job" data-user-id="${user.id}">
                    ${jobTitles.map((title) => optionHtml(title, title, user.jobTitle || displayUserRole(user))).join('')}
                  </select>`}
            </label>
            <label>
              <span>所属小组</span>
              <input class="user-edit-department" list="teamGroupOptions" data-user-id="${user.id}" value="${escapeHtml(user.departmentName || '结构组')}" ${canEditRoleDepartment ? '' : 'disabled'}>
            </label>
            <label>
              <span>重置登录密码</span>
              <input class="user-edit-password" data-user-id="${user.id}" type="password" placeholder="留空保持原密码" ${canEditPassword ? '' : 'disabled'} autocomplete="new-password" readonly onfocus="this.removeAttribute('readonly')">
            </label>
          </div>
          <div class="task-actions user-management-actions">
            <button class="btn btn-secondary btn-sm user-cancel-edit-btn" data-user-id="${user.id}" type="button">取消</button>
            <button class="task-btn user-save-btn" data-user-id="${user.id}" type="button">
              <i class="fas fa-check"></i> 保存修改
            </button>
          </div>
        </form>` : ''}
      </div>
    `;
    }).join('')
    : `<div class="empty-state"><i class="fas fa-users"></i><p>${kw ? '未找到匹配的团队成员' : '暂无可管理人员'}</p></div>`;
}

async function saveUserById(userId) {
  const card = document.querySelector(`.user-management-item[data-user-id="${Number(userId)}"]`);
  if (!card) return;
  const targetUser = state.users.find((u) => Number(u.id) === Number(userId));
  const payload = {
    displayName: card.querySelector('.user-edit-display-name')?.value.trim() || targetUser?.displayName || '',
    jobTitle: card.querySelector('.user-edit-job')?.value,
    role: card.querySelector('.user-edit-role')?.value || targetUser?.role || 'staff',
    departmentName: card.querySelector('.user-edit-department')?.value.trim(),
    newPassword: card.querySelector('.user-edit-password')?.value.trim()
  };
  if (!payload.displayName || !payload.jobTitle || !payload.departmentName) {
    showGlobalToast('姓名、岗位和所属小组不能为空', 'error');
    return;
  }
  await request(`/users/${userId}`, { method: 'PATCH', body: JSON.stringify(payload) });
  editingManagedUserId = null;
  await loadUsers();
  const updatedCurrentUser = state.users.find((user) => Number(user.id) === Number(state.user?.id));
  if (updatedCurrentUser) {
    state.user = updatedCurrentUser;
    $('serverUserName').textContent = state.user.displayName;
    $('serverUserRole').textContent = displayUserRoleDept(state.user);
    renderCurrentUserAvatar();
    syncSettingsAccountPanel();
  }
  renderUserManagement();
  renderTaskAssignees();
  showGlobalToast(`成员 ${targetUser?.displayName || ''} 信息已保存`, 'success');
}

async function createNewUserFromPanel() {
  if (!canManageWorkspace()) return;
  const displayName = $('newUserName')?.value.trim() || '';
  const jobTitle = $('newUserJob')?.value || '';
  const departmentName = $('newUserDept')?.value.trim() || '结构组';
  const password = $('newUserPass')?.value.trim() || '';
  if (!displayName || !jobTitle || !password) {
    setOperationFeedback('addUserFeedback', '请填写成员姓名、岗位和初始密码');
    return;
  }
  if (password.length < 4) {
    setOperationFeedback('addUserFeedback', '初始密码至少需要 4 位');
    return;
  }
  const btn = $('submitAddUserBtn');
  if (btn) btn.disabled = true;
  setOperationFeedback('addUserFeedback', '');
  try {
    await request('/users', {
      method: 'POST',
      body: JSON.stringify({ displayName, jobTitle, departmentName, password })
    });
    if ($('newUserName')) $('newUserName').value = '';
    if ($('newUserPass')) $('newUserPass').value = '';
    if ($('addUserPanel')) $('addUserPanel').hidden = true;
    await loadUsers();
    renderUserManagement();
    renderTaskAssignees();
    showGlobalToast(`新成员 ${displayName} 创建成功`, 'success');
  } catch (error) {
    setOperationFeedback('addUserFeedback', error.message || '创建成员失败');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function deleteUserById(userId) {
  const user = state.users.find((item) => String(item.id) === String(userId));
  if (!user) return;
  const ok = await showAppConfirm(`确定删除 ${user.displayName} 吗？该人员的备忘录也会一并删除。`, {
    title: '删除成员',
    icon: 'fas fa-user-times',
    confirmText: '确认删除',
    isDanger: true
  });
  if (!ok) return;
  await request(`/users/${user.id}`, { method: 'DELETE' });
  await loadUsers();
  await loadMemos();
  renderUserManagement();
  renderTaskAssignees();
  showGlobalToast(`成员 ${user.displayName} 已删除`, 'success');
}

function dataManagementStats() {
  const memos = getVisibleMemos();
  const completed = memos.filter((memo) => memo.completed).length;
  const pending = memos.length - completed;
  const sortedByDate = [...memos].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const sortedByUpdate = [...memos].sort((a, b) => new Date(b.updatedAt || b.createdAt || b.date) - new Date(a.updatedAt || a.createdAt || a.date));
  return {
    total: memos.length,
    completed,
    pending,
    completionRate: memos.length ? `${Math.round((completed / memos.length) * 100)}%` : '0%',
    oldest: sortedByDate[0]?.date || '无',
    latest: sortedByUpdate[0] ? new Date(sortedByUpdate[0].updatedAt || sortedByUpdate[0].createdAt || sortedByUpdate[0].date).toLocaleString('zh-CN') : '无'
  };
}

function updateStats() {
  const stats = dataManagementStats();
  const map = {
    totalMemos: stats.total,
    completedMemos: stats.completed,
    pendingMemos: stats.pending,
    completionRate: stats.completionRate,
    totalMemosStat: stats.total,
    completedMemosStat: stats.completed,
    pendingMemosStat: stats.pending,
    oldestMemoStat: stats.oldest,
    latestUpdateStat: stats.latest
  };
  Object.entries(map).forEach(([id, value]) => { if ($(id)) $(id).textContent = value; });
}

function opsSummaryCard(icon, title, value, subtitle, level = 'normal') {
  return `
    <div class="ops-card">
      <div class="ops-card-title">
        <span><i class="${icon}"></i> ${escapeHtml(title)}</span>
        <span class="${opsLevelClass(level)}">${opsLevelText(level)}</span>
      </div>
      <div class="ops-card-value">${escapeHtml(value)}</div>
      <div class="ops-card-subtitle">${escapeHtml(subtitle)}</div>
    </div>
  `;
}

function opsInfoRow(label, value) {
  return `<div class="ops-info-row"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`;
}

function renderOpsDisk(disk) {
  const level = disk.level || 'normal';
  const available = disk.available !== false;
  const identity = disk.device || disk.path;
  return `
    <div class="ops-disk-item">
      <div class="ops-disk-top">
        <span>${escapeHtml(disk.label)} · ${escapeHtml(identity)}</span>
        <span>${available ? `${Number(disk.usedPercent || 0).toFixed(1)}%` : '容量暂不可读'}</span>
      </div>
      <div class="ops-card-subtitle ops-disk-purpose">挂载目录 ${escapeHtml(disk.path)}${disk.filesystem ? ` · ${escapeHtml(disk.filesystem)}` : ''}${disk.purpose ? ` · ${escapeHtml(disk.purpose)}` : ''}</div>
      ${available ? `<div class="ops-progress">
        <div class="ops-progress-bar ${level === 'normal' ? '' : level}" style="width:${Math.min(100, Number(disk.usedPercent || 0))}%"></div>
      </div>
      <div class="ops-card-subtitle">
        已用 ${formatBytes(disk.usedBytes)} / 总量 ${formatBytes(disk.totalBytes)}，可用 ${formatBytes(disk.availableBytes)}
      </div>` : ''}
    </div>
  `;
}

function renderOpsStorageLocations(storage) {
  const database = storage.locations?.find((item) => item.kind === 'database' && item.verified);
  if (!database) return '';
  return `
    <div class="ops-section ops-storage-section">
      <h4><i class="fas fa-folder-open"></i> 数据存放位置</h4>
      <div class="ops-storage-lead"><i class="fas fa-database"></i><span>当前日历数据存放在<strong>${escapeHtml(database.diskLabel)}</strong>（${escapeHtml(database.device)}）</span></div>
      <div class="ops-storage-locations">
        ${(storage.locations || []).map((item) => `
          <div class="ops-storage-location">
            <div><strong>${escapeHtml(item.label)}</strong><span>${escapeHtml(item.diskLabel)} · ${escapeHtml(item.device)}</span></div>
            <code>${escapeHtml(item.hostPath)}</code>
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

function renderOpsStatus() {
  const box = $('opsMonitorContent');
  if (!box) return;
  const data = state.opsStatus;
  if (!data) {
    box.innerHTML = '<div class="empty-state"><i class="fas fa-server"></i><p>点击刷新状态获取服务器信息</p></div>';
    return;
  }

  const runtime = data.runtime || {};
  const memory = runtime.memory || {};
  const database = data.database || {};
  const connectionPool = database.connectionPool || {};
  const processInfo = runtime.process || {};
  const storage = data.storage || {};
  const disks = storage.disks || data.disks || [];
  box.innerHTML = `
    <div class="ops-status-summary">
      ${opsSummaryCard('fas fa-heartbeat', '总体状态', opsLevelText(data.level), `检查时间：${new Date(data.checkedAt).toLocaleString('zh-CN')}`, data.level)}
      ${opsSummaryCard('fas fa-memory', '内存使用', `${Number(memory.usedPercent || 0).toFixed(1)}%`, `${formatBytes(memory.usedBytes)} / ${formatBytes(memory.totalBytes)}`, memory.level)}
      ${opsSummaryCard('fas fa-microchip', '系统负载', `${Number(runtime.loadPercent || 0).toFixed(1)}%`, `${runtime.cpuCount || 0} 核 · 1分钟负载 ${(runtime.loadAverage?.[0] || 0).toFixed(2)}`)}
      ${opsSummaryCard('fas fa-database', '数据库', formatBytes(database.databaseSizeBytes), `${database.userCount || 0} 个用户 · ${database.memoCount || 0} 条任务`)}
    </div>

    <div class="ops-section">
      <h4><i class="fas fa-hdd"></i> ${storage.scope === 'host' ? `服务器磁盘容量（${disks.length}）` : '容器可见文件系统'}</h4>
      <div class="ops-disk-list">
        ${disks.map(renderOpsDisk).join('')}
      </div>
    </div>

    <details class="fn-ops-details">
      <summary><i class="fas fa-sliders-h"></i> 查看底层运行环境与存储路径详情</summary>
      <div class="fn-ops-details-body">
        ${renderOpsStorageLocations(storage)}
        <div class="ops-section">
          <h4><i class="fas fa-server"></i> 运行环境参数</h4>
          <div class="ops-info-grid">
            ${opsInfoRow('容器主机名', runtime.hostname || '-')}
            ${opsInfoRow('系统', `${runtime.platform || '-'} ${runtime.arch || ''} ${runtime.release || ''}`)}
            ${opsInfoRow('系统运行时间', formatDuration(runtime.uptimeSeconds))}
            ${opsInfoRow('后端进程运行时间', formatDuration(processInfo.uptimeSeconds))}
            ${opsInfoRow('Node 版本', processInfo.nodeVersion || '-')}
            ${opsInfoRow('后端进程内存', formatBytes(processInfo.memoryUsage?.rss))}
            ${opsInfoRow('数据库连接池', `总 ${connectionPool.totalConnections || 0} · 空闲 ${connectionPool.idleConnections || 0} · 等待 ${connectionPool.waitingRequests || 0}`)}
            ${opsInfoRow('部门数量', String(database.departmentCount || 0))}
            ${opsInfoRow(storage.scope === 'host' ? '服务器挂载目录' : '容器目录', (data.mounts || []).map((item) => item.target).join('、') || '-')}
          </div>
        </div>
        ${(data.notes || []).length ? `
        <div class="ops-section">
          <h4><i class="fas fa-info-circle"></i> 监控说明</h4>
          <ul class="ops-note-list">
            ${(data.notes || []).map((note) => `<li>${escapeHtml(note)}</li>`).join('')}
          </ul>
        </div>` : ''}
      </div>
    </details>
  `;
}

async function refreshOpsStatus() {
  if (state.user?.role !== 'admin' || state.opsLoading) return;
  state.opsLoading = true;
  const box = $('opsMonitorContent');
  const btn = $('refreshOpsStatus');
  const prevBtnHtml = btn?.innerHTML;
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-sync-alt fa-spin"></i> 刷新中';
  }
  if (box && !state.opsStatus) {
    box.innerHTML = '<div class="empty-state"><i class="fas fa-spinner fa-spin"></i><p>正在读取服务器状态...</p></div>';
  }
  try {
    state.opsStatus = await request('/ops/status');
    renderOpsStatus();
  } catch (error) {
    if (box && !state.opsStatus) {
      box.innerHTML = `<div class="empty-state"><i class="fas fa-exclamation-triangle"></i><p>${escapeHtml(error.message)}</p></div>`;
    } else {
      showGlobalToast(`刷新状态失败：${error.message}`, 'error');
    }
  } finally {
    state.opsLoading = false;
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = prevBtnHtml || '<i class="fas fa-sync-alt"></i> 刷新状态';
    }
  }
}

function reminderMemos() {
  return state.reminders.filter((memo) => !memo.completed);
}

function reminderMemoTitle(memo) {
  const title = memo.title || '无标题';
  if (!canManageWorkspace() || !memo.ownerName) return title;
  return `[${memo.ownerName}] ${title}`;
}

function updateReminderBadge() {
  const now = new Date();
  const settings = readReminderSettings();
  const count = state.reminders.filter((memo) => {
    if (!memo || memo.completed) return false;
    if (settings.scope !== 'all' && Number(memo.ownerId) !== Number(state.user?.id)) return false;
    if (memo.planKind === 'plan' && !settings.includeWeeklyPlans && !memo.isUrged) return false;
    return isOverdueMemo(memo, now) || isDueSoonMemo(memo, now) || memo.isUrged;
  }).length;
  const badge = $('reminderBadge');
  const bell = $('floatingReminder');
  if (!badge || !bell) return;
  badge.textContent = count > 99 ? '99+' : String(count);
  badge.style.display = count ? 'flex' : 'none';
  bell.classList.toggle('reminder-pulse', count > 0);
  bell.setAttribute('aria-label', count ? `提醒中心，${count} 条未完成事项` : '提醒中心');
}

function getFilteredReminderMemos() {
  const now = new Date();
  const pending = reminderMemos();
  if (state.reminderFilter === 'overdue') {
    return pending.filter((memo) => isOverdueMemo(memo, now));
  }
  if (state.reminderFilter === 'duesoon') {
    return pending.filter((memo) => isDueSoonMemo(memo, now));
  }
  if (state.reminderFilter === 'urged') {
    return pending.filter((memo) => memo.isUrged);
  }
  return pending;
}

function updateReminderTabCounts() {
  const now = new Date();
  const pending = reminderMemos();
  const allCount = pending.length;
  const overdueCount = pending.filter((memo) => isOverdueMemo(memo, now)).length;
  const dueSoonCount = pending.filter((memo) => isDueSoonMemo(memo, now)).length;
  const urgedCount = pending.filter((memo) => memo.isUrged).length;

  if ($('reminderCountAll')) $('reminderCountAll').textContent = allCount;
  if ($('reminderCountOverdue')) $('reminderCountOverdue').textContent = overdueCount;
  if ($('reminderCountDueSoon')) $('reminderCountDueSoon').textContent = dueSoonCount;
  if ($('reminderCountUrged')) $('reminderCountUrged').textContent = urgedCount;

  document.querySelectorAll('#reminderFilterTabs .reminder-tab').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.filter === state.reminderFilter);
  });
}

function updateReminderSelectionUI() {
  const filtered = getFilteredReminderMemos();
  const selectedCount = state.selectedReminderIds.size;
  const totalCount = filtered.length;

  const countEl = $('reminderSelectedCount');
  if (countEl) {
    countEl.textContent = `已选 ${selectedCount} 项`;
  }

  const selectAllCb = $('reminderSelectAll');
  if (selectAllCb) {
    selectAllCb.checked = totalCount > 0 && filtered.every((m) => state.selectedReminderIds.has(String(m.id)));
    selectAllCb.indeterminate = selectedCount > 0 && selectedCount < totalCount;
    selectAllCb.disabled = totalCount === 0;
  }

  const urgeBtn = $('reminderUrgeBtn');
  if (urgeBtn) {
    urgeBtn.style.display = canManageWorkspace() && totalCount > 0 ? 'inline-flex' : 'none';
    urgeBtn.disabled = selectedCount === 0;
    urgeBtn.innerHTML = selectedCount > 0
      ? `<i class="fas fa-bullhorn"></i> 批量催办 (${selectedCount})`
      : '<i class="fas fa-bullhorn"></i> 批量催办';
  }

  const batchCompleteBtn = $('reminderBatchCompleteBtn');
  if (batchCompleteBtn) {
    batchCompleteBtn.style.display = totalCount > 0 ? 'inline-flex' : 'none';
    batchCompleteBtn.disabled = selectedCount === 0;
    batchCompleteBtn.innerHTML = selectedCount > 0
      ? `<i class="fas fa-check-double"></i> 一键完成 (${selectedCount})`
      : '<i class="fas fa-check-double"></i> 一键完成';
  }

  const actionsEl = document.querySelector('.reminder-actions');
  if (actionsEl) {
    actionsEl.style.display = totalCount > 0 ? '' : 'none';
  }
}

function renderReminderList() {
  const now = new Date();
  const filtered = getFilteredReminderMemos();
  updateReminderTabCounts();

  const listEl = $('reminderList');
  if (!listEl) return;

  const errorHtml = state.reminderError ? `<p class="operation-feedback" role="alert">提醒更新失败：${escapeHtml(state.reminderError)}</p>` : '';

  if (!filtered.length) {
    listEl.innerHTML = errorHtml + '<div class="empty-state"><i class="fas fa-check-circle" style="color:var(--ui-success, #10b981)"></i><p>当前分类下暂无事项</p></div>';
    updateReminderSelectionUI();
    return;
  }

  listEl.innerHTML = errorHtml + filtered.map((memo) => {
    const isOverdue = isOverdueMemo(memo, now);
    const isDueSoon = isDueSoonMemo(memo, now);
    const isSelected = state.selectedReminderIds.has(String(memo.id));
    const deadline = memoDeadlineDate(memo);
    const dueFormatted = deadline ? deadline.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : (memo.date || '');
    
    let dueTagHtml = '';
    if (isOverdue) {
      dueTagHtml = '<span class="reminder-due-tag overdue">已逾期</span>';
    } else if (isDueSoon) {
      dueTagHtml = '<span class="reminder-due-tag duesoon">即将到期</span>';
    }

    const urgedBadge = memo.isUrged
      ? '<span class="reminder-badge-urged"><i class="fas fa-fire"></i> 催办中</span>'
      : '';

    return `
      <div class="reminder-item-row ${isSelected ? 'is-selected' : ''} ${isOverdue ? 'is-overdue' : ''} ${memo.isUrged ? 'is-urged' : ''}" data-memo-id="${memo.id}">
        <label class="reminder-item-checkbox-label">
          <input type="checkbox" class="reminder-item-checkbox" data-memo-id="${memo.id}" ${isSelected ? 'checked' : ''}>
        </label>
        <div class="reminder-item-content" data-memo-id="${memo.id}">
          <div class="reminder-item-top">
            <span class="reminder-item-title">${escapeHtml(reminderMemoTitle(memo))}</span>
            ${urgedBadge}
          </div>
          <div class="reminder-item-details">
            <span><i class="far fa-clock"></i> 截止：${escapeHtml(dueFormatted)}</span>
            ${dueTagHtml}
          </div>
        </div>
      </div>
    `;
  }).join('');

  updateReminderSelectionUI();
}

function toggleReminderSelection(memoId) {
  const idStr = String(memoId);
  if (state.selectedReminderIds.has(idStr)) {
    state.selectedReminderIds.delete(idStr);
  } else {
    state.selectedReminderIds.add(idStr);
  }

  const row = document.querySelector(`.reminder-item-row[data-memo-id="${idStr}"]`);
  if (row) {
    const isSelected = state.selectedReminderIds.has(idStr);
    row.classList.toggle('is-selected', isSelected);
    const cb = row.querySelector('.reminder-item-checkbox');
    if (cb) cb.checked = isSelected;
  }
  updateReminderSelectionUI();
}

function toggleSelectAllReminders(checked) {
  const filtered = getFilteredReminderMemos();
  if (checked) {
    filtered.forEach((m) => state.selectedReminderIds.add(String(m.id)));
  } else {
    filtered.forEach((m) => state.selectedReminderIds.delete(String(m.id)));
  }

  document.querySelectorAll('.reminder-item-row').forEach((row) => {
    const id = row.dataset.memoId;
    const isSelected = state.selectedReminderIds.has(id);
    row.classList.toggle('is-selected', isSelected);
    const cb = row.querySelector('.reminder-item-checkbox');
    if (cb) cb.checked = isSelected;
  });

  updateReminderSelectionUI();
}

function setReminderFilter(filter) {
  state.reminderFilter = filter;
  renderReminderList();
}

async function batchCompleteReminders() {
  const filtered = getFilteredReminderMemos();
  const ids = state.selectedReminderIds.size > 0
    ? Array.from(state.selectedReminderIds).map(Number)
    : filtered.map((m) => Number(m.id));

  if (!ids.length) {
    alert('当前没有待完成的事项');
    return;
  }

  const confirmMsg = state.selectedReminderIds.size > 0
    ? `确定要将勾选的 ${ids.length} 个事项一键标记为已完成吗？`
    : `确定要将当前分类下的全部 ${ids.length} 个事项一键标记为已完成吗？`;

  const ok = await showAppConfirm(confirmMsg, {
    title: '批量完成确认',
    icon: 'fas fa-check-double',
    confirmText: '批量完成'
  });
  if (!ok) return;

  const btn = $('reminderBatchCompleteBtn');
  const originalHtml = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 处理中...';
  }

  try {
    const res = await request('/memos/batch-complete', {
      method: 'POST',
      body: JSON.stringify({ memoIds: ids })
    });

    state.selectedReminderIds.clear();
    await loadReminders();
    await loadMemos({ force: true });
    renderReminderList();

    const toast = document.createElement('div');
    toast.className = 'operation-feedback success';
    toast.style.margin = '10px 0 0';
    const skipped = res.skippedIds?.length || 0;
    toast.innerHTML = `<i class="fas fa-check-circle"></i> 已完成 ${res.count ?? 0} 个事项${skipped ? `；跳过 ${skipped} 个（需选择交付状态、等待验收或无权限）` : ''}`;
    $('reminderList')?.prepend(toast);
    setTimeout(() => toast.remove(), 3500);
  } catch (error) {
    alert(`批量完成失败：${error.message}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = originalHtml;
    }
  }
}

async function batchUrgeReminders() {
  if (!canManageWorkspace()) return;
  const filtered = getFilteredReminderMemos();
  const ids = state.selectedReminderIds.size > 0
    ? Array.from(state.selectedReminderIds).map(Number)
    : filtered.filter((m) => isOverdueMemo(m, new Date())).map((m) => Number(m.id));

  if (!ids.length) {
    alert('请勾选要催办的任务，或确认列表中是否存在逾期任务');
    return;
  }

  const confirmMsg = state.selectedReminderIds.size > 0
    ? `确定要向工程师客户端下发这 ${ids.length} 个任务的催办提醒通知吗？`
    : `确定要向工程师客户端下发全部 ${ids.length} 个逾期任务的催办提醒通知吗？`;

  const okUrge = await showAppConfirm(confirmMsg, {
    title: '下发催办通知',
    icon: 'fas fa-bell',
    confirmText: '确认下发'
  });
  if (!okUrge) return;

  const btn = $('reminderUrgeBtn');
  const originalHtml = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 下发中...';
  }

  try {
    const res = await request('/memos/urge', {
      method: 'POST',
      body: JSON.stringify({ memoIds: ids })
    });

    await loadReminders();
    renderReminderList();

    const usersStr = (res.urgedUsers || []).join('、');
    const toast = document.createElement('div');
    toast.className = 'operation-feedback success';
    toast.style.margin = '10px 0 0';
    toast.innerHTML = `<i class="fas fa-bullhorn"></i> 已成功下发催办通知给工程师（${escapeHtml(usersStr || '相关责任人')}）共 ${res.count} 项！`;
    $('reminderList')?.prepend(toast);
    setTimeout(() => toast.remove(), 4500);
  } catch (error) {
    alert(`下发催办通知失败：${error.message}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = originalHtml;
    }
  }
}

async function showReminderModal() {
  renderReminderList();
  showDialog('reminderModal', 'closeReminderModal');
  updateReminderBadge();
}

function closeReminderModal() {
  hideDialog('reminderModal');
  updateReminderBadge();
}

function showEngineerUrgeBanner(notifications) {
  if (!Array.isArray(notifications) || !notifications.length) {
    dismissEngineerUrgeBanner();
    return;
  }
  let banner = $('engineerUrgeBanner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'engineerUrgeBanner';
    banner.className = 'engineer-urge-banner';
    document.body.appendChild(banner);
  }

  const urgeList = notifications.filter(n => n.type === 'urge');
  const reviewList = notifications.filter(n => n.type === 'review');
  const likeList = notifications.filter(n => n.type === 'like');
  const deliveryList = notifications.filter(n => !['urge', 'review', 'like'].includes(n.type));
  const hasUrge = urgeList.length > 0 || notifications.some(n => n.type === 'return');

  banner.classList.toggle('banner-praise', !hasUrge);

  let contentHtml = '';
  if (notifications.length === 1) {
    const single = notifications[0];
    if (single.type === 'like') {
      contentHtml = `<i class="fas fa-thumbs-up" style="color:#fef08a;"></i> <span><strong>${escapeHtml(single.senderName || '管理员')}</strong> 为您的事项点赞：${escapeHtml(single.content || single.title)} <span style="font-size:0.8rem;opacity:0.88;margin-left:4px;">(点击日历定位)</span></span>`;
    } else if (single.type === 'review') {
      contentHtml = `<i class="fas fa-check-circle" style="color:#a7f3d0;"></i> <span><strong>${escapeHtml(single.senderName || '管理员')}</strong> 已审阅：${escapeHtml(single.content || single.title)} <span style="font-size:0.8rem;opacity:0.88;margin-left:4px;">(点击日历定位)</span></span>`;
    } else {
      contentHtml = `<i class="fas fa-bell" style="color:#fecaca;"></i> <span><strong>${escapeHtml(single.type === 'urge' ? '催办提醒' : single.title)}：</strong>${escapeHtml(single.content || single.title)} <span style="font-size:0.8rem;opacity:0.88;margin-left:4px;">(点击查看事项)</span></span>`;
    }
  } else {
    const parts = [];
    if (urgeList.length) parts.push(`<i class="fas fa-bullhorn"></i> <strong>${urgeList.length}</strong> 个任务被催办`);
    if (reviewList.length) parts.push(`<i class="fas fa-check-double"></i> <strong>${reviewList.length}</strong> 条事项已审阅`);
    if (likeList.length) parts.push(`<i class="fas fa-thumbs-up"></i> <strong>${likeList.length}</strong> 个事项获点赞`);
    if (deliveryList.length) parts.push(`<i class="fas fa-bell"></i> <strong>${deliveryList.length}</strong> 条交付审核消息`);
    contentHtml = `<span>${parts.join('，')} <span style="font-size:0.8rem;opacity:0.88;margin-left:4px;">(点击日历定位)</span></span>`;
  }

  banner.innerHTML = `
    ${contentHtml}
    <button class="close-banner" type="button" title="关闭通知">&times;</button>
  `;
  banner.style.display = 'flex';
  requestAnimationFrame(() => {
    banner.style.opacity = '1';
    banner.style.transform = 'translateX(-50%)';
  });

  banner.onclick = async (e) => {
    if (e.target.closest('.close-banner')) {
      e.stopPropagation();
      if (await markNotificationsRead(notifications)) dismissEngineerUrgeBanner();
      return;
    }

    const target = notifications.find((notice) => notice.memoId);
    if (target) {
      const opened = await navigateToAndHighlightMemos([target.memoId]);
      if (opened) {
        await markNotificationsRead(notifications.filter((notice) => notice.memoId === target.memoId));
        await checkEngineerNotifications();
      }
    } else {
      await openNotificationHistory();
    }
  };
}

async function navigateToAndHighlightMemos(memoIds) {
  if (!Array.isArray(memoIds) || !memoIds.length) return false;
  try {
  const target = await request(`/memos/${memoIds[0]}`);
  const memo = target.memo;
  if (!memo?.date) throw new Error('事项不存在，请到消息记录中查看原提醒');

  // 1. 关闭可能遮挡日历的浮层与弹窗
  hideMemoHoverTooltip();
  hideDialog('memoModal');
  hideDialog('reminderModal');
  hideDialog('dailyDetailModal');
  hideDialog('functionsModal');

  // 2. 若在周计划界面或其他视图，切回日历视图
  if (state.activeView !== 'calendar') {
    closeWeeklyPlanPage();
  }

  const [year, month] = memo.date.split('-').map(Number);
  state.currentDate = new Date(year, month - 1, 1);
  state.selectedUserId = String(memo.ownerId);
  state.calendarStatusFilter = 'all';
  if ($('searchInput')) $('searchInput').value = '';

  // 同步联动顶部人员选择下拉框 (原生 select 与 自定义 dropdown)
  if (canManageWorkspace()) {
    if (!state.users || !state.users.some((u) => String(u.id) === state.selectedUserId)) {
      try {
        await loadUsers();
      } catch (_) {}
    }
  }
  const memberSelect = $('serverMemberSelect');
  if (memberSelect) memberSelect.value = state.selectedUserId;
  renderCustomMemberOptions();

  await loadMemos({ force: true });
  syncMemosLocally(memo);
  const memoIdStrs = memoIds.map(String);
  executeMemosHighlight(memoIdStrs);
  await openMemoModal(memo.id);
  return $('memoModal')?.classList.contains('active') && String(state.selectedMemoId) === String(memo.id);
  } catch (error) {
    showGlobalToast(`未能打开事项：${error.message}。提醒已保留，可稍后重试。`, 'error');
    return false;
  }
}

function executeMemosHighlight(memoIdStrs) {
  // 收集所有匹配的事项元素（去重，保持顺序）
  const allEls = [];
  memoIdStrs.forEach((id) => {
    const btns = document.querySelectorAll(`.day-memo-item[data-memo-id="${id}"]`);
    btns.forEach(btn => {
      if (!allEls.includes(btn)) allEls.push(btn);
    });
  });

  if (!allEls.length) return;

  // 高亮单个元素并可选滚动到视口中央
  function highlightEl(el, shouldScroll = true) {
    const dayCell = el.closest('.calendar-day');

    // 重置并触发 memo 高亮
    el.classList.remove('memo-praise-highlight');
    void el.offsetWidth;
    el.classList.add('memo-praise-highlight');
    setTimeout(() => el.classList.remove('memo-praise-highlight'), 3700);

    // 重置并触发日历格子边框高亮
    if (dayCell) {
      dayCell.classList.remove('calendar-day-praise-flash');
      void dayCell.offsetWidth;
      dayCell.classList.add('calendar-day-praise-flash');
      setTimeout(() => dayCell.classList.remove('calendar-day-praise-flash'), 3700);
    }

    if (shouldScroll) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }
  }

  // 一屏日历下同时高亮所有命中的事项，首条确保滚入视口
  allEls.forEach((el, idx) => highlightEl(el, idx === 0));

  if (allEls.length === 1) {
    return;
  }

  // 多条事项：弹出分页导航浮层，方便逐条聚焦
  let current = 0;
  let autoDismiss = null;

  const oldPager = document.getElementById('praisePager');
  if (oldPager) oldPager.remove();

  const pager = document.createElement('div');
  pager.id = 'praisePager';

  function resetAutoDismiss() {
    if (autoDismiss) clearTimeout(autoDismiss);
    autoDismiss = setTimeout(() => {
      if (document.getElementById('praisePager') === pager) {
        pager.classList.add('pager-out');
        setTimeout(() => pager.remove(), 280);
      }
    }, 4500);
  }

  function renderPager() {
    pager.innerHTML = `
      <button id="praisePrev" ${current === 0 ? 'disabled' : ''} title="上一条">&#8592;</button>
      <span class="pager-label">&#10024; ${current + 1} / ${allEls.length}</span>
      <button id="praiseNext" ${current === allEls.length - 1 ? 'disabled' : ''} title="下一条">&#8594;</button>
      <button class="pager-close" id="praisePagerClose" title="关闭">&#10005;</button>
    `;
    document.getElementById('praisePrev').onclick = () => {
      if (current > 0) {
        current--;
        highlightEl(allEls[current], true);
        renderPager();
        resetAutoDismiss();
      }
    };
    document.getElementById('praiseNext').onclick = () => {
      if (current < allEls.length - 1) {
        current++;
        highlightEl(allEls[current], true);
        renderPager();
        resetAutoDismiss();
      }
    };
    document.getElementById('praisePagerClose').onclick = () => {
      if (autoDismiss) clearTimeout(autoDismiss);
      pager.classList.add('pager-out');
      setTimeout(() => pager.remove(), 280);
    };
  }

  renderPager();
  document.body.appendChild(pager);
  resetAutoDismiss();
}

async function markNotificationsRead(notifications) {
  if (!state.token) return false;
  const ids = Array.isArray(notifications) ? notifications.map(n => n.id).filter(Boolean) : [];
  try {
    if (ids.length) {
      await request('/notifications/read', { method: 'POST', body: JSON.stringify({ ids }) });
    } else {
      await request('/notifications/read', { method: 'POST', body: JSON.stringify({ all: true }) });
    }
    const readIds = new Set(ids.map(String));
    state.engineerNotifications = ids.length ? state.engineerNotifications.filter((notice) => !readIds.has(String(notice.id))) : [];
    return true;
  } catch (error) {
    showGlobalToast('已读状态保存失败，提醒已保留，请稍后重试', 'info');
    return false;
  }
}

async function openNotificationHistory() {
  if (!state.token) return;
  closeReminderModal();
  let dialog = $('notificationHistoryDialog');
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'notificationHistoryDialog';
    dialog.className = 'notification-history-dialog';
    dialog.setAttribute('aria-labelledby', 'notificationHistoryTitle');
    dialog.innerHTML = `
      <header class="nh-header">
        <h3 class="nh-title" id="notificationHistoryTitle"><i class="fas fa-history" aria-hidden="true"></i> 消息记录</h3>
        <div class="nh-header-actions">
        <button type="button" class="nh-clear" data-history-clear title="清空消息记录" aria-label="清空消息记录" disabled>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6M14 10v6"/></svg>
        </button>
        <button type="button" class="nh-close" data-history-close aria-label="关闭消息记录">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
        </div>
      </header>
      <div class="nh-list" role="list" aria-live="polite"></div>
      <footer class="nh-footer">
        <button type="button" class="nh-load-more" data-history-more hidden>加载更多</button>
        <span class="nh-hint">已读消息会保留，可手动清空</span>
      </footer>`;
    document.body.appendChild(dialog);
    dialog.querySelector('[data-history-close]').onclick = () => dialog.close();
    setupDialogBackdropClose(dialog.id);
  }
  if (!dialog.open) dialog.showModal();
  const token = state.token;
  let notices = [], nextCursor = null, busy = false;
  const list = dialog.querySelector('.nh-list');
  const more = dialog.querySelector('[data-history-more]');
  const clear = dialog.querySelector('[data-history-clear]');

  function updateControls() {
    more.disabled = busy;
    clear.disabled = busy || !notices.length;
  }

  function render() {
    list.innerHTML = notices.length ? notices.map((notice) => `
      <article class="nh-item${notice.isRead ? '' : ' unread'}" role="listitem" data-notice-id="${Number(notice.id)}">
        <div class="nh-item-head">
          <strong class="nh-item-title">${escapeHtml(notice.title)}</strong>
          ${notice.isRead ? '<span class="nh-read-label">已读</span>' : '<span class="nh-unread-dot" role="img" aria-label="未读"></span>'}
        </div>
        <p class="nh-item-body">${escapeHtml(notice.content)}</p>
        <div class="nh-item-foot">
          <time class="nh-item-time">${escapeHtml(new Date(notice.createdAt).toLocaleString('zh-CN', { hour12: false }))}</time>
          <div class="nh-item-actions">
            ${notice.memoId ? '<button type="button" class="nh-action-link" data-history-view>查看事项 →</button>' : '<span class="nh-action-gone">事项已删除</span>'}
            ${!notice.isRead ? '<button type="button" class="nh-action-read" data-history-read>标为已读</button>' : ''}
          </div>
        </div>
      </article>`).join('') : '<div class="empty-state">暂无消息记录</div>';
    more.hidden = !nextCursor;
    updateControls();
    more.textContent = '加载更多';
  }

  async function load(append = false) {
    if (busy) return;
    busy = true; updateControls();
    if (!append) list.innerHTML = '<div class="empty-state">正在读取消息…</div>';
    try {
      const result = await request(`/notifications/history${append && nextCursor ? `?before=${nextCursor}` : ''}`);
      if (state.token !== token || !dialog.open) return;
      notices = append ? [...notices, ...result.notifications] : result.notifications;
      nextCursor = result.nextCursor;
      render();
    } catch (error) {
      if (state.token !== token || !dialog.open) return;
      if (!append) list.innerHTML = `<div class="operation-feedback error" role="alert">消息读取失败：${escapeHtml(error.message)}</div>`;
      else showGlobalToast(`消息读取失败：${error.message}`, 'error');
      more.hidden = false;
      more.textContent = '重新加载';
    } finally { busy = false; updateControls(); }
  }

  list.onclick = async (event) => {
    const view = event.target.closest('[data-history-view]');
    const read = event.target.closest('[data-history-read]');
    if ((!view && !read) || busy || state.token !== token) return;
    const row = event.target.closest('[data-notice-id]');
    const notice = notices.find((item) => String(item.id) === row?.dataset.noticeId);
    if (!notice) return;
    busy = true;
    updateControls();
    try {
      if (view && !await navigateToAndHighlightMemos([notice.memoId])) return;
      if (!notice.isRead && await markNotificationsRead([notice])) notice.isRead = true;
      render();
      await checkEngineerNotifications();
      if (view) dialog.close();
    } finally { busy = false; updateControls(); }
  };
  clear.onclick = async () => {
    if (busy || !notices.length || state.token !== token) return;
    const ok = await showAppConfirm('清空当前账号的消息记录（包括未读消息）？', {
      title: '清空通知消息',
      icon: 'fas fa-trash-alt',
      confirmText: '清空',
      isDanger: true
    });
    if (!ok) return;
    const throughId = Math.max(...notices.map((notice) => Number(notice.id)));
    busy = true; updateControls();
    let cleared = false;
    try {
      const result = await request('/notifications/clear', { method: 'POST', body: JSON.stringify({ throughId }) });
      if (state.token !== token) return;
      state.notificationChangeVersion = (state.notificationChangeVersion || 0) + 1;
      state.engineerNotifications = (state.engineerNotifications || []).filter((notice) => Number(notice.id) > throughId);
      if (state.engineerNotifications.length) showEngineerUrgeBanner(state.engineerNotifications);
      else dismissEngineerUrgeBanner();
      updateReminderBadge();
      notices = []; nextCursor = null; render();
      showGlobalToast(`已清空 ${result.count ?? 0} 条消息记录`, 'success');
      cleared = true;
    } catch (error) {
      if (state.token === token) showGlobalToast(`清空失败：${error.message}`, 'error');
    } finally { busy = false; updateControls(); }
    if (cleared) {
      await load();
      await checkEngineerNotifications();
    }
  };
  more.textContent = '加载更多';
  more.hidden = true;
  more.onclick = () => load(Boolean(nextCursor));
  await load();
}

function dismissEngineerUrgeBanner() {
  const banner = $('engineerUrgeBanner');
  if (banner) {
    banner.style.opacity = '0';
    banner.style.transform = 'translate(-50%, -20px)';
    setTimeout(() => {
      if (banner.style.opacity === '0') banner.style.display = 'none';
    }, 200);
  }
}

async function checkEngineerNotifications({ fromTimer = false } = {}) {
  if (!state.token) return;
  if (fromTimer && (document.hidden || state.notificationPollBusy)) return;
  const token = state.token;
  const version = state.notificationChangeVersion || 0;
  const currentList = Array.isArray(state.engineerNotifications) ? state.engineerNotifications : [];
  const currentIdsKey = currentList.map((n) => `${n.id}:${n.isRead ? 1 : 0}`).join(',');
  const bannerConsistent = currentList.length === 0 ? !$('engineerUrgeBanner') : Boolean($('engineerUrgeBanner'));
  const canUseEtag = Boolean(
    state.notificationEtag
    && state.notificationEtagToken === token
    && state.notificationIdsKey === currentIdsKey
    && bannerConsistent
  );
  const headers = canUseEtag ? { 'If-None-Match': state.notificationEtag } : {};
  state.notificationPollBusy = true;
  try {
    const res = await request('/notifications', { headers });
    if (state.token !== token || version !== (state.notificationChangeVersion || 0)) return;
    if (res.notModified) return;
    const nextList = Array.isArray(res.notifications) ? res.notifications : [];
    state.engineerNotifications = nextList;
    state.notificationIdsKey = nextList.map((n) => `${n.id}:${n.isRead ? 1 : 0}`).join(',');
    state.notificationEtag = res.etag || '';
    state.notificationEtagToken = token;
    if (nextList.length) {
      showEngineerUrgeBanner(nextList);
    } else {
      dismissEngineerUrgeBanner();
    }
    updateReminderBadge();
  } catch (e) {
    // 忽略静默网络异常
  } finally {
    state.notificationPollBusy = false;
  }
}

function openExcelExportPanel() {
  if (!canManageWorkspace()) {
    exportStaffCalendarExcel();
    return;
  }
  openFunctionsModal('dataManagement');
}

async function exportStaffCalendarExcel() {
  try {
    const months = visibleMonths();
    const startMonth = monthKey(months[0] || state.currentDate);
    const count = String(state.monthsToShow || 1);
    const params = new URLSearchParams({
      startMonth,
      months: count
    });
    const response = await fetch(`${apiBase}/exports/calendar?${params.toString()}`, {
      headers: { Authorization: `Bearer ${state.token}` }
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.message || '导出失败');
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${state.user?.displayName || '我的'}工作日历_${startMonth}.xls`;
    link.click();
    URL.revokeObjectURL(url);
  } catch (error) {
    alert(error.message || '导出失败');
  }
}

function defaultExcelSelectedUserIds() {
  if (state.selectedUserId === 'all') return state.users.map((user) => String(user.id));
  return [String(state.selectedUserId)];
}

function normalizeExcelSelectedUserIds() {
  const validIds = new Set(state.users.map((user) => String(user.id)));
  const selectedIds = Array.isArray(state.excelSelectedUserIds)
    ? state.excelSelectedUserIds
    : defaultExcelSelectedUserIds();
  state.excelSelectedUserIds = Array.from(new Set(selectedIds.map(String).filter((id) => validIds.has(id))));
}

function renderExcelUserPicker() {
  const picker = $('excelUserPicker');
  const selectionCount = $('excelSelectionCount');
  if (!picker) return;

  normalizeExcelSelectedUserIds();
  const selectedIds = new Set(state.excelSelectedUserIds);
  if (selectionCount) selectionCount.textContent = `已选择 ${selectedIds.size} / ${state.users.length} 人`;

  picker.innerHTML = state.users.length
    ? state.users.map((user) => {
      const id = String(user.id);
      const selected = selectedIds.has(id);
      return `
        <label class="excel-user-option ${selected ? 'selected' : ''}">
          <input type="checkbox" data-excel-user-id="${id}" ${selected ? 'checked' : ''}>
          <span class="excel-user-option-content">
            <span class="excel-user-option-name">${escapeHtml(user.displayName)}</span>
            <span class="excel-user-option-meta">${escapeHtml(displayUserRole(user))} · ${escapeHtml(user.departmentName || '')}</span>
          </span>
        </label>
      `;
    }).join('')
    : '<div class="excel-user-picker-empty">暂无可导出人员</div>';
}

function renderExcelExportPanel({ preserveDraft = false } = {}) {
  const panel = $('excelExportPanel');
  if (!panel) return;
  const isAdmin = state.user?.role === 'admin';
  panel.hidden = !isAdmin;
  if (!isAdmin) return;

  const startMonth = $('excelStartMonth');
  const monthCount = $('excelMonthCount');
  if (startMonth && !preserveDraft) startMonth.value = monthKey(state.currentDate);
  if (monthCount && !preserveDraft) monthCount.value = String(state.monthsToShow);
  renderExcelUserPicker();
}

function selectedExcelUserIds() {
  normalizeExcelSelectedUserIds();
  return [...state.excelSelectedUserIds];
}

function setExcelUserSelected(userId, selected) {
  normalizeExcelSelectedUserIds();
  const id = String(userId);
  const selectedIds = new Set(state.excelSelectedUserIds);
  if (selected) selectedIds.add(id);
  else selectedIds.delete(id);
  state.excelSelectedUserIds = Array.from(selectedIds);
  renderExcelUserPicker();
}

function selectAllExcelUsers() {
  state.excelSelectedUserIds = state.users.map((user) => String(user.id));
  renderExcelUserPicker();
}

function selectCurrentExcelUser() {
  const currentId = state.selectedUserId !== 'all' ? String(state.selectedUserId) : String(state.user?.id || '');
  state.excelSelectedUserIds = currentId ? [currentId] : [];
  renderExcelUserPicker();
}

function clearExcelUserSelection() {
  state.excelSelectedUserIds = [];
  renderExcelUserPicker();
}

async function exportTeamWeeklyReport() {
  if (!canManageWorkspace()) return;
  const button = $('wpPageExportTeamReportBtn');
  if (button?.disabled) return;
  const { monday, nextMonday, nextSunday } = getWeekRange(state.weeklyPlanDate);
  const weekStart = dateKey(monday);
  const nextMonKey = dateKey(nextMonday);
  const nextSunKey = dateKey(nextSunday);
  const originalHtml = button?.innerHTML;
  if (button) { button.disabled = true; button.textContent = '导出中…'; }
  try {
    const response = await fetch(`${apiBase}/exports/weekly-report?${new URLSearchParams({ weekStart })}`, {
      headers: { Authorization: `Bearer ${state.token}` }
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.message || '全员周报导出失败');
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url; link.download = `全员周报-${weekStart}.xlsx`;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    const nextItemCount = (state.weeklyMemos || []).filter(m => m.date >= nextMonKey && m.date <= nextSunKey).length;
    const hasNextSummary = (state.weeklySummaries || []).some(s => s.weekStart === nextMonKey && (s.goals?.trim() || s.deliverables?.trim()));
    showWeeklyFeedback(
      (nextItemCount > 0 || hasNextSummary)
        ? `全员周报已导出（含下周 ${nextMonKey.slice(5)}~${nextSunKey.slice(5)} 预排 ${nextItemCount} 项，已汇总至 P 列）`
        : `全员周报已导出（下周 ${nextMonKey.slice(5)}~${nextSunKey.slice(5)} 尚无预排记录，P 列已标注暂未录入）`
    );
  } catch (error) { showWeeklyFeedback(error.message, 'error'); }
  finally { if (button) { button.disabled = false; button.innerHTML = originalHtml; } }
}

async function exportExcelData() {
  if (state.user?.role !== 'admin') {
    alert('只有管理员可以导出 Excel');
    return;
  }

  const startMonth = $('excelStartMonth')?.value || monthKey(state.currentDate);
  const months = $('excelMonthCount')?.value || String(state.monthsToShow);
  const userIds = selectedExcelUserIds();
  if (!userIds.length) {
    alert('请选择至少一个导出人员');
    return;
  }

  const params = new URLSearchParams({
    startMonth,
    months,
    userIds: userIds.join(',')
  });
  const response = await fetch(`${apiBase}/exports/calendar?${params.toString()}`, {
    headers: { Authorization: `Bearer ${state.token}` }
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || 'Excel 导出失败');
  }

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `工作日历-${startMonth}-${months}个月.xls`;
  link.click();
  URL.revokeObjectURL(url);
}

async function exportData() {
  if (!canManageWorkspace()) return;
  const button = $('exportData');
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
  const payload = await request('/backups/export', {
    method: 'POST', body: JSON.stringify({ scope: state.selectedUserId, memoIds: getVisibleMemos().map((memo) => memo.id) })
  });
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  if (blob.size > 20 * 1024 * 1024) throw new Error('备份超过 20MB，请缩小月份或人员范围后分批导出');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `work-calendar-${dateKey(new Date())}.json`;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showGlobalToast(`已备份 ${payload.memos.length} 条完整事项${payload.memos.length > payload.selectedCount ? '（含关联结转记录）' : ''}及 ${payload.weeklySummaries.length} 份周总结`, 'success');
  } catch (error) {
    showGlobalToast(`备份失败：${error.message}`, 'error');
  } finally { if (button) button.disabled = false; }
}

function importData() {
  if (!canManageWorkspace()) return;
  $('importFileInput')?.click();
}

function parseImportMemos(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.memos)) return payload.memos;
  throw new Error('导入文件格式不正确，未找到 memos 数据');
}

async function handleImportFile(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file || !canManageWorkspace() || state.backupImportBusy) return;
  state.backupImportBusy = true;

  try {
    if (file.size > 20 * 1024 * 1024) throw new Error('备份文件超过 20MB，请使用分批导出的备份');
    const payload = JSON.parse(await file.text());
    const memos = parseImportMemos(payload);
    if (!memos.length) {
      alert('导入文件里没有可导入记录');
      return;
    }
    const ok = await showAppConfirm(`恢复 ${memos.length} 条事项及相关周总结？首次恢复会新增事项并保留完整正文、交付审核与结转关系，同一备份重复导入不会重复新增。账号按用户名匹配；任何错误会撤销整次导入。`, {
      title: '数据恢复确认',
      icon: 'fas fa-file-import',
      confirmText: '开始恢复'
    });
    if (!ok) return;
    const result = await request('/backups/import', { method: 'POST', body: JSON.stringify(payload) });
    await syncMemoMutationOrReload({});
    alert(`${result.reused ? '此备份已恢复，未重复新增' : '恢复成功'}：${result.count} 条事项，新增 ${result.summaryCount} 份周总结。${result.warnings?.length ? `\n${result.warnings.join('\n')}` : ''}`);
  } catch (error) {
    alert(`导入失败：${error.message}`);
  } finally { state.backupImportBusy = false; }
}

function clearAllData() {
  if (!canManageWorkspace()) return;
  alert('服务器版不支持前端清空全部数据。如需清理，请走管理员后台或数据库备份后处理。');
}

async function completeAllMemosForMonth(month) {
  const allUncompleted = getVisibleMemos().filter((memo) => memo.date.startsWith(month) && !memo.completed && !memo.rolloverToId);
  if (!allUncompleted.length) return;
  const confirmMsg = canManageWorkspace()
    ? `确认验收 ${month} 的事项？只有已选择成果交付的任务会完成，其余保留待办。`
    : `确认完成 ${month} 的日常事务？交付任务仍需管理员验收，其他事项会跳过。`;
  const ok = await showAppConfirm(confirmMsg, {
    title: '月度批量完成',
    icon: 'fas fa-calendar-check',
    confirmText: '确认执行'
  });
  if (!ok) return;
  try {
    const result = await request('/memos/batch-complete', {
      method: 'POST', body: JSON.stringify({ memoIds: allUncompleted.map((memo) => memo.id) })
    });
    await syncMemoMutationOrReload({});
    const skipped = result.skippedIds?.length || 0;
    showGlobalToast(`已完成 ${result.count ?? 0} 项${skipped ? `；跳过 ${skipped} 项，请补选交付状态或等待验收` : ''}`, skipped ? 'info' : 'success');
  } catch (error) {
    showGlobalToast(`批量完成失败：${error.message}`, 'error');
  }
}

async function toggleMemoCompletion(memoId) {
  const memo = findKnownMemoById(memoId);
  if (!memo) return;
  if (!memo.completed && !canManageWorkspace() && !String(memo.actualDeliverable || '').trim()) {
    if ($('dailyDetailModal')?.classList.contains('active')) {
      closeDailyDetailModal();
    }
    await openMemoModal(memo.id);
    setTimeout(() => remindSelectDeliverable(), 80);
    showGlobalToast('请先在【成果交付】下拉框选择交付状态（如：已经邮件交付审核 / 已经微信发送审核）', 'info');
    return;
  }
  const data = await request(`/memos/${memo.id}`, { method: 'PATCH', body: JSON.stringify({ completed: !memo.completed }) });
  await syncMemoMutationOrReload(data);
}

async function deleteMemoById(memoId) {
  const ok = await showAppConfirm('确定要删除这个备忘录吗？此操作不可撤销。', {
    title: '删除备忘录',
    icon: 'fas fa-trash-alt',
    confirmText: '删除',
    isDanger: true
  });
  if (!ok) return;
  try {
    await request(`/memos/${memoId}`, { method: 'DELETE' });
    removeMemosLocally(memoId);
    showGlobalToast('备忘录已删除', 'success');
  } catch (error) {
    showGlobalToast(`删除失败：${error.message || '网络请求异常'}`, 'error');
  }
}

function handleDayMemosWheel(event) {
  const list = event.target.closest?.('.day-memos');
  if (!list) return;
  const canScroll = list.scrollHeight > list.clientHeight + 1;
  if (!canScroll) return;

  const delta = event.deltaY;
  const atTop = list.scrollTop <= 0;
  const atBottom = Math.ceil(list.scrollTop + list.clientHeight) >= list.scrollHeight;
  const shouldScrollInside = (delta < 0 && !atTop) || (delta > 0 && !atBottom);
  if (!shouldScrollInside) return;

  event.preventDefault();
  event.stopPropagation();
  list.scrollTop += delta;
}

function initEventListeners() {
  initAppConfirmModal();
  document.addEventListener('keydown', handleDialogKeydown);
  document.addEventListener('keydown', (event) => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.matches?.('.day-number-text[role="button"]')) {
      event.preventDefault();
      event.target.click();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refreshMemosInBackground();
  });
  $('saveMemo').addEventListener('click', (event) => {
    event?.preventDefault();
    event?.stopPropagation();
    saveMemo();
  });
  $('deleteMemo').addEventListener('click', (event) => {
    event?.preventDefault();
    deleteMemo();
  });
  $('cancelMemo').addEventListener('click', (event) => {
    event?.preventDefault();
    closeMemoModal();
  });
  $('closeMemoModal').addEventListener('click', (event) => {
    event?.preventDefault();
    closeMemoModal();
  });
  $('memoContent').addEventListener('input', updateMarkdownPreview);
  $('memoContent').addEventListener('keydown', continueOrderedMemoLine);
  $('memoTextToolbar')?.addEventListener('click', handleMemoTextToolbarClick);
  $('memoTemplateChipsBar')?.addEventListener('click', handleMemoTemplateChipsClick);
  $('memoTabEdit')?.addEventListener('click', () => switchMemoContentTab('edit'));
  $('memoTabPreview')?.addEventListener('click', () => switchMemoContentTab('preview'));
  $('quickDueChips')?.addEventListener('click', handleQuickDueChipClick);
  $('memoForm')?.addEventListener('submit', (event) => {
    event?.preventDefault();
    saveMemo();
  });
  $('memoCompleted')?.addEventListener('change', () => {
    const cb = $('memoCompleted');
    const actualVal = String($('memoActualDeliverable')?.value || '').trim();
    if (cb?.checked && !actualVal) {
      cb.checked = false;
      remindSelectDeliverable();
    }
    syncMemoCompletedState();
  });
  $('memoActualDeliverable')?.addEventListener('change', async () => {
    const actualVal = String($('memoActualDeliverable')?.value || '').trim();
    const cb = $('memoCompleted');
    if (!actualVal && cb && cb.checked) {
      cb.checked = false;
    }
    $('memoDeliveryPanel')?.classList.remove('is-attention');
    setOperationFeedback('memoSaveFeedback', '');
    syncMemoCompletedState();

    try {
      if (state.selectedMemoId) {
        if (actualVal) {
          localStorage.setItem(`calendarMemoDeliverable_${state.selectedMemoId}`, actualVal);
        } else {
          localStorage.removeItem(`calendarMemoDeliverable_${state.selectedMemoId}`);
        }
      } else {
        if (actualVal) {
          localStorage.setItem('calendarDraftDeliverable', actualVal);
        } else {
          localStorage.removeItem('calendarDraftDeliverable');
        }
      }
      if (actualVal) {
        localStorage.setItem('calendarLastDeliverable', actualVal);
      }
    } catch (_) {}

    if (state.selectedMemoId && actualVal) {
      const memoId = state.selectedMemoId;
      patchKnownMemoFields(memoId, { actualDeliverable: actualVal });
      const isRoutine = isRoutineDeliverableChoice(actualVal);
      const isAdmin = canManageWorkspace();
      const isChecked = Boolean(cb?.checked);
      const nextCompleted = isAdmin ? isChecked : (isRoutine ? isChecked : false);
      const nextDeliveryStatus = isAdmin
        ? (isChecked ? 'confirmed' : (!isRoutine ? 'submitted' : 'in_progress'))
        : (!isRoutine ? 'submitted' : (isChecked ? 'confirmed' : 'in_progress'));
      try {
        const res = await request(`/memos/${memoId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            actualDeliverable: actualVal,
            completed: nextCompleted,
            deliveryStatus: nextDeliveryStatus
          })
        });
        if (res?.memo) {
          syncMemosLocally(res.memo);
          if (String(state.selectedMemoId) === String(memoId)) {
            updateMemoDeliveryModalUI(res.memo, !$('memoActualDeliverable')?.disabled);
            const draftSession = editorDraftSessions.memo;
            if (editorDraftIsCurrent(draftSession) && draftSession.serverSource) {
              const source = memoEditorServerSource(res.memo);
              const deliveryFields = ['actualDeliverable', 'completed', 'deliveryStatus'];
              const sameContent = Object.keys(source).filter(field => !deliveryFields.includes(field))
                .every(field => source[field] === draftSession.serverSource[field]);
              if (sameContent) {
                draftSession.serverSource = source;
                const values = memoEditorServerValues(res.memo);
                draftSession.baseline.actualDeliverable = values.actualDeliverable;
                draftSession.baseline.completed = values.completed;
                draftSession.lastValues = null;
                persistEditorDraft('memo');
              }
            }
          }
        }
      } catch (_) {}
    }
  });
  $('btnModalConfirmDelivery')?.addEventListener('click', async () => {
    if (!state.selectedMemoId) return;
    const btn = $('btnModalConfirmDelivery');
    if (btn) btn.disabled = true;
    try {
      const ok = await handleAdminDeliveryReview(state.selectedMemoId, 'confirm-delivery');
      if (ok) closeMemoModal();
    } catch (err) {
      setOperationFeedback('memoSaveFeedback', err.message || '确认成果失败');
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  $('btnModalReturnDelivery')?.addEventListener('click', async () => {
    if (!state.selectedMemoId) return;
    const btn = $('btnModalReturnDelivery');
    if (btn) btn.disabled = true;
    try {
      const ok = await handleAdminDeliveryReview(state.selectedMemoId, 'return-delivery');
      if (ok) closeMemoModal();
    } catch (err) {
      setOperationFeedback('memoSaveFeedback', err.message || '退回修改失败');
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  $('closeDailyDetailModal').addEventListener('click', closeDailyDetailModal);
  $('closeDailyDetailModalBtn').addEventListener('click', closeDailyDetailModal);
  $('addNewMemoBtn').addEventListener('click', openDetailedMemoFromDaily);
  $('openDetailedFromDailyBtn')?.addEventListener('click', openDetailedMemoFromDaily);
  $('dailyPrevDayBtn')?.addEventListener('click', () => { void shiftDailyDetailDay(-1); });
  $('dailyNextDayBtn')?.addEventListener('click', () => { void shiftDailyDetailDay(1); });
  $('dailyTodayBtn')?.addEventListener('click', () => { void shiftDailyDetailDay(0); });
  $('leaderboardCollapseToStripBtn')?.addEventListener('click', () => setLeaderboardMode('strip'));
  $('quickAddMemo').addEventListener('click', () => { void quickAddMemo(); });
  $('quickMemoTitle').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      void quickAddMemo();
    }
  });
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      if ($('memoModal')?.classList.contains('active') && !state.memoSaveBusy) {
        event.preventDefault();
        $('saveMemo')?.click();
      }
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      if (state.activeView === 'calendar' && !$('memoModal')?.classList.contains('active') && !$('functionsModal')?.classList.contains('active')) {
        event.preventDefault();
        const searchEl = $('searchInput');
        if (searchEl) {
          searchEl.removeAttribute('readonly');
          searchEl.focus();
          searchEl.select();
        }
      }
    }
  });
  $('floatingReminder').addEventListener('click', showReminderModal);
  $('closeReminderModal').addEventListener('click', closeReminderModal);
  $('floatingFunctions').addEventListener('click', () => openFunctionsModal('taskPublish'));
  $('closeFunctionsModal').addEventListener('click', closeFunctionsModal);
  $('closeFunctionsModalBtn')?.addEventListener('click', closeFunctionsModal);
  $('refreshOpsStatus')?.addEventListener('click', refreshOpsStatus);
  $('wpBackToCalendar')?.addEventListener('click', closeWeeklyPlanPage);
  $('wpPagePrevWeek')?.addEventListener('click', () => shiftWeeklyPlanWeek(-1));
  $('wpPageNextWeek')?.addEventListener('click', () => shiftWeeklyPlanWeek(1));
  $('wpPageThisWeek')?.addEventListener('click', setWeeklyPlanToCurrentWeek);
  $('wpPageViewPersonalBtn')?.addEventListener('click', () => switchWeeklyPlanView('personal'));
  $('wpPageViewTeamBtn')?.addEventListener('click', () => switchWeeklyPlanView('team'));
  $('wpPageCopyReportBtn')?.addEventListener('click', copyWeeklyReportMarkdown);
  $('wpPageExportTeamReportBtn')?.addEventListener('click', exportTeamWeeklyReport);
  $('wpPageRefreshBtn')?.addEventListener('click', async () => {
    await Promise.allSettled([loadMemos({ force: true }), loadWeeklyPlanData({ force: true })]);
  });
  $('toolbarPublish').addEventListener('click', () => openFunctionsModal('taskPublish'));
  $('toolbarNewMemo')?.addEventListener('click', () => openMemoModal(null, new Date()));
  $('mobileFabAdd')?.addEventListener('click', () => openMemoModal(null, new Date()));
  $('btnSelectAllAssignees')?.addEventListener('click', selectAllTaskAssignees);
  $('btnClearAssignees')?.addEventListener('click', clearTaskAssignees);
  $('toolbarDashboard')?.addEventListener('click', openDashboardPage);
  $('dashboardBackToCalendar')?.addEventListener('click', closeDashboardPage);
  $('dashboardPrevMonth')?.addEventListener('click', () => shiftVisibleMonth(-1));
  $('dashboardNextMonth')?.addEventListener('click', () => shiftVisibleMonth(1));
  $('dashboardThisMonth')?.addEventListener('click', async () => {
    state.calendarStatusFilter = 'all';
    state.currentDate = new Date();
    const targetRangeKey = currentMemoRangeKey();
    const cached = state.memoMonthCache ? state.memoMonthCache.get(currentMemoCacheKey(targetRangeKey)) : null;
    if (cached && Array.isArray(cached.memos)) {
      state.memos = cached.memos;
      state.memoEtag = cached.etag || '';
      state.memoRangeKey = targetRangeKey;
      refreshMemoViews();
    } else {
      state.memos = [];
      state.memoRangeKey = targetRangeKey;
      refreshMemoViews();
    }
    await loadMemos();
  });
  $('dashboardExportBtn')?.addEventListener('click', openExcelExportPanel);
  $('dashboardRefresh')?.addEventListener('click', async () => {
    const icon = $('dashboardRefresh')?.querySelector('i');
    icon?.classList.add('fa-spin');
    try {
      await loadMemos({ force: true });
    } finally {
      icon?.classList.remove('fa-spin');
    }
  });
  $('closeDashboardTaskModal')?.addEventListener('click', closeDashboardTaskList);
  $('closeDashboardTaskModalBtn')?.addEventListener('click', closeDashboardTaskList);
  $('dashboardTaskModal')?.addEventListener('click', (event) => { if (event.target === event.currentTarget) closeDashboardTaskList(); });
  $('dashboardTaskFilterSelect')?.addEventListener('change', (event) => setDashboardTaskFilter(event.target.value));
  $('dashboardTaskSearch')?.addEventListener('input', (event) => {
    state.dashboardTaskQuery = event.target.value.trim();
    state.dashboardTaskLimit = 25;
    renderDashboardTaskList();
    $('dashboardTaskList').scrollTop = 0;
  });
  $('dashboardTaskMore')?.addEventListener('click', () => { state.dashboardTaskLimit += 25; renderDashboardTaskList(); });
  $('toolbarExport').addEventListener('click', openExcelExportPanel);
  $('toolbarImport').addEventListener('click', importData);
  $('exportData').addEventListener('click', exportData);
  $('exportExcel')?.addEventListener('click', async () => {
    try {
      await exportExcelData();
    } catch (error) {
      alert(error.message);
    }
  });
  $('excelSelectAllUsers')?.addEventListener('click', selectAllExcelUsers);
  $('excelSelectCurrentUser')?.addEventListener('click', selectCurrentExcelUser);
  $('excelClearUserSelection')?.addEventListener('click', clearExcelUserSelection);
  $('excelUserPicker')?.addEventListener('change', (event) => {
    const option = event.target.closest?.('input[data-excel-user-id]');
    if (option) setExcelUserSelected(option.dataset.excelUserId, option.checked);
  });
  $('importData').addEventListener('click', importData);
  $('importFileInput')?.addEventListener('change', handleImportFile);
  $('clearData').addEventListener('click', clearAllData);
  $('viewStats').addEventListener('click', updateStats);
  $('publishTask').addEventListener('click', publishTask);
  $('reminderFilterTabs')?.addEventListener('click', (event) => {
    const tab = event.target.closest('.reminder-tab');
    if (tab) {
      event.stopPropagation();
      setReminderFilter(tab.dataset.filter);
    }
  });
  $('reminderSelectAll')?.addEventListener('change', (event) => {
    toggleSelectAllReminders(event.target.checked);
  });
  $('reminderBatchCompleteBtn')?.addEventListener('click', batchCompleteReminders);
  $('notificationHistoryBtn')?.addEventListener('click', openNotificationHistory);
  $('reminderUrgeBtn')?.addEventListener('click', batchUrgeReminders);
  const guardAutofillInput = (el) => {
    if (!el || el.dataset.autofillGuarded) return;
    el.dataset.autofillGuarded = 'true';
    const unlock = () => { el.removeAttribute('readonly'); };
    el.addEventListener('pointerdown', unlock);
    el.addEventListener('focus', unlock);
    el.addEventListener('blur', () => {
      if (!el.value) el.setAttribute('readonly', '');
    });
  };
  ['searchInput', 'selfOldPassword', 'selfNewPassword', 'newUserPass'].forEach((id) => guardAutofillInput($(id)));
  $('searchInput').addEventListener('input', () => { $('clearSearch').style.display = $('searchInput').value.trim() ? 'block' : 'none'; renderMultiMonthCalendar(); renderMobileAgenda(); });
  $('clearSearch').addEventListener('click', () => {
    const el = $('searchInput');
    if (el) {
      el.value = '';
      if (document.activeElement !== el) el.setAttribute('readonly', '');
    }
    $('clearSearch').style.display = 'none';
    renderMultiMonthCalendar();
    renderMobileAgenda();
  });
  const monthSelect = $('monthCountSelect');
  if (monthSelect) {
    monthSelect.value = String(state.monthsToShow);
    renderCustomMonthOptions();
    monthSelect.addEventListener('change', async (event) => {
      state.calendarStatusFilter = 'all';
      state.monthsToShow = Number(event.target.value);
      localStorage.setItem('calendarMonthCount', String(state.monthsToShow));
      renderCustomMonthOptions();
      const targetRangeKey = currentMemoRangeKey();
      const cached = state.memoMonthCache ? state.memoMonthCache.get(currentMemoCacheKey(targetRangeKey)) : null;
      if (cached && Array.isArray(cached.memos)) {
        state.memos = cached.memos;
        state.memoEtag = cached.etag || '';
        state.memoRangeKey = targetRangeKey;
        refreshMemoViews();
      } else {
        state.memos = [];
        state.memoRangeKey = targetRangeKey;
        refreshMemoViews();
      }
      await loadMemos();
    });
  }
  ['prevMonth', 'calendarPrevMonth'].forEach((id) => $(id)?.addEventListener('click', () => shiftVisibleMonth(-1)));
  ['nextMonth', 'calendarNextMonth'].forEach((id) => $(id)?.addEventListener('click', () => shiftVisibleMonth(1)));
  $('goTodayBtn')?.addEventListener('click', async () => {
    state.calendarStatusFilter = 'all';
    state.currentDate = new Date();
    const targetRangeKey = currentMemoRangeKey();
    const cached = state.memoMonthCache ? state.memoMonthCache.get(currentMemoCacheKey(targetRangeKey)) : null;
    if (cached && Array.isArray(cached.memos)) {
      state.memos = cached.memos;
      state.memoEtag = cached.etag || '';
      state.memoRangeKey = targetRangeKey;
      refreshMemoViews();
    } else {
      state.memos = [];
      state.memoRangeKey = targetRangeKey;
      refreshMemoViews();
    }
    await loadMemos();
    const todayEl = document.querySelector('.calendar-day.today');
    if (todayEl) {
      todayEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });
  $('themeToggleBtn')?.addEventListener('click', (event) => {
    event.stopPropagation();
    event.preventDefault();
    toggleTheme(event.currentTarget);
    $('themeToggleBtn')?.blur();
  });

  document.querySelectorAll('#functionsModal .tab').forEach((tab) => tab.addEventListener('click', () => setActiveTab(tab.dataset.tab)));
  $('functionsSectionSelect')?.addEventListener('change', (event) => setActiveTab(event.target.value));
  document.querySelector('#functionsModal .tabs')?.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const tabs = [...document.querySelectorAll('#functionsModal .tab')].filter((tab) => tab.getClientRects().length);
    const currentIndex = tabs.indexOf(event.target.closest('.tab'));
    if (currentIndex < 0) return;
    event.preventDefault();
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
      : (currentIndex + (event.key === 'ArrowDown' ? 1 : -1) + tabs.length) % tabs.length;
    setActiveTab(tabs[index].dataset.tab);
    tabs[index].focus();
  });
  ['reminderCheckInterval', 'reminderAdvanceTime', 'enableSoundReminder', 'enableDesktopNotification', 'reminderScope', 'reminderIncludeWeeklyPlans'].forEach((id) => {
    $(id)?.addEventListener('change', () => { $('functionsReminderSaveStatus').textContent = '有未保存的修改'; });
  });

  document.addEventListener('click', async (event) => {
    const themeToggle = event.target.closest('#loginThemeToggle');
    if (themeToggle) {
      event.stopPropagation();
      toggleTheme(themeToggle);
      return;
    }
    const color = event.target.closest('.color-option');
    if (color) {
      if (color.dataset.target === 'task') state.selectedTaskColor = color.dataset.color;
      else state.selectedMemoColor = color.dataset.color;
      renderColorOptions(color.dataset.color, color.dataset.target);
      if (color.dataset.target !== 'task') persistEditorDraft('memo');
      return;
    }
    const assigneeMode = event.target.closest('.task-assignee-mode');
    if (assigneeMode) { event.stopPropagation(); setTaskAssigneeMode(assigneeMode.dataset.mode); return; }
    const assigneeTag = event.target.closest('.assignee-tag');
    if (assigneeTag) { event.stopPropagation(); toggleTaskAssignee(assigneeTag.dataset.userId); return; }
    const dashboardUserTarget = event.target.closest('.dashboard-user-row[data-dashboard-user-id]');
    if (dashboardUserTarget) { event.stopPropagation(); openDashboardUserDrawer(dashboardUserTarget.dataset.dashboardUserId); return; }
    const dashboardDateTarget = event.target.closest('[data-dashboard-date]');
    if (dashboardDateTarget) { event.stopPropagation(); openDashboardDateDrawer(dashboardDateTarget.dataset.dashboardDate); return; }
    const dashCtxActionBtn = event.target.closest('[data-dash-ctx-action]');
    if (dashCtxActionBtn) {
      event.stopPropagation();
      const action = dashCtxActionBtn.dataset.dashCtxAction;
      const uid = Number(dashCtxActionBtn.dataset.userId);
      if (action === 'clear') {
        state.dashboardTaskOwnerId = null;
        state.dashboardTaskDate = '';
        state.dashboardTaskLimit = 25;
        renderDashboardTaskList();
      } else if (action === 'weekly' && uid) {
        closeDashboardTaskList();
        state.weeklyTargetUserId = uid;
        openWeeklyPlanPage(state.currentDate, 'personal');
      } else if (action === 'calendar' && uid) {
        closeDashboardTaskList();
        jumpToUserCalendar(uid);
      }
      return;
    }
    const dashboardRiskTarget = event.target.closest('.dashboard-risk-item[data-memo-id]');
    if (dashboardRiskTarget) { event.stopPropagation(); await openDashboardMemo(dashboardRiskTarget.dataset.memoId); return; }
    const dashboardListTarget = event.target.closest('[data-dashboard-list-filter]');
    if (dashboardListTarget) { openDashboardTaskList(dashboardListTarget.dataset.dashboardListFilter); return; }
    const dashboardRiskFilter = event.target.closest('[data-dashboard-risk-filter]');
    if (dashboardRiskFilter && canManageWorkspace() && dashboardRiskKinds.includes(dashboardRiskFilter.dataset.dashboardRiskFilter)) {
      state.dashboardRiskFilter = dashboardRiskFilter.dataset.dashboardRiskFilter;
      renderDashboardRisks();
      $('dashboardRiskFilters').querySelector(`[data-dashboard-risk-filter="${state.dashboardRiskFilter}"]`)?.focus({ preventScroll: true });
      return;
    }
    const dashboardTaskFilter = event.target.closest('[data-dashboard-task-filter]');
    if (dashboardTaskFilter) { setDashboardTaskFilter(dashboardTaskFilter.dataset.dashboardTaskFilter); return; }
    const dashboardTaskTarget = event.target.closest('[data-dashboard-memo-id]');
    if (dashboardTaskTarget) { await openDashboardMemo(dashboardTaskTarget.dataset.dashboardMemoId); return; }
    const statusFilter = event.target.closest('[data-status-filter]');
    if (statusFilter) {
      event.stopPropagation();
      const targetFilter = statusFilter.dataset.statusFilter;
      const nextFilter = (state.calendarStatusFilter === targetFilter && targetFilter !== 'all') ? 'all' : targetFilter;
      setCalendarStatusFilter(nextFilter);
      return;
    }
    const resetCalBtn = event.target.closest('[data-action="reset-calendar-filters"]');
    if (resetCalBtn) {
      event.stopPropagation();
      resetAllCalendarFilters();
      return;
    }
    const dailyFilterBtn = event.target.closest('[data-daily-filter]');
    if (dailyFilterBtn) {
      event.stopPropagation();
      state.dailyDetailFilter = dailyFilterBtn.dataset.dailyFilter || 'all';
      if (state.dailyDetailDate) loadDailyDetailMemos(state.dailyDetailDate);
      return;
    }
    const lbStripPill = event.target.closest('.lb-strip-pill[data-lb-user-id]');
    if (lbStripPill) {
      event.stopPropagation();
      jumpToUserCalendar(lbStripPill.dataset.lbUserId, { allowToggleOff: true });
      return;
    }
    const lbModeBtn = event.target.closest('[data-lb-mode]');
    if (lbModeBtn) {
      event.stopPropagation();
      setLeaderboardMode(lbModeBtn.dataset.lbMode);
      return;
    }
    const leaderboardTarget = event.target.closest('.leaderboard-card[data-user-id], .leaderboard-champion[data-user-id]');
    if (leaderboardTarget) { event.stopPropagation(); jumpToUserCalendar(leaderboardTarget.dataset.userId, { allowToggleOff: true }); return; }
    const agendaStatus = event.target.closest('.mobile-agenda-status[data-id]');
    if (agendaStatus) {
      event.stopPropagation();
      await toggleMemoCompletion(agendaStatus.dataset.id);
      return;
    }
    const agendaItem = event.target.closest('.mobile-agenda-item[data-memo-id]');
    if (agendaItem) { event.stopPropagation(); await openMemoModal(agendaItem.dataset.memoId); return; }
    if (event.target.closest('#mobileAgendaAdd')) { event.stopPropagation(); await openMemoModal(null, state.selectedAgendaDate); return; }
    const memoItem = event.target.closest('.day-memo-item');
    if (memoItem) {
      event.stopPropagation();
      hideMemoHoverTooltip();
      await openMemoModal(memoItem.dataset.memoId);
      return;
    }
    const completeBtn = event.target.closest('.task-btn-complete');
    if (completeBtn) { event.stopPropagation(); await toggleMemoCompletion(completeBtn.dataset.id); return; }
    const reactBtn = event.target.closest('.task-btn-react');
    if (reactBtn) {
      event.stopPropagation();
      if (!canManageWorkspace()) return;
      const memoId = reactBtn.dataset.id;
      const action = reactBtn.dataset.action;
      reactBtn.disabled = true;
      try {
        const res = await request(`/memos/${memoId}/react`, {
          method: 'POST',
          body: JSON.stringify({ action })
        });
        if (res && res.ok) {
          patchKnownMemoFields(memoId, { isReviewed: res.isReviewed, isLiked: res.isLiked });
          setMemoReactions(memoId, { isRead: res.isReviewed, isLiked: res.isLiked });
          if (state.dailyDetailDate) {
            loadDailyDetailMemos(state.dailyDetailDate);
          }
          updateMemoCellStamps(memoId, res.isReviewed, res.isLiked);
        }
      } catch (err) {
        showGlobalToast(err.message || '操作失败', 'error');
      } finally {
        reactBtn.disabled = false;
      }
      return;
    }
    const singleCarryBtn = event.target.closest('.task-btn-carryover');
    if (singleCarryBtn) {
      event.stopPropagation();
      await carryOverSingleMemoToNextDay(singleCarryBtn.dataset.id, singleCarryBtn);
      return;
    }
    const editBtn = event.target.closest('.task-btn-edit');
    if (editBtn) {
      event.stopPropagation();
      hideMemoHoverTooltip();
      closeFunctionsModal();
      closeDailyDetailModal();
      closeReminderModal();
      await openMemoModal(editBtn.dataset.id);
      return;
    }
    const taskTitleTarget = event.target.closest('.task-title[data-memo-id]');
    if (taskTitleTarget) {
      event.stopPropagation();
      hideMemoHoverTooltip();
      closeFunctionsModal();
      closeDailyDetailModal();
      closeReminderModal();
      await openMemoModal(taskTitleTarget.dataset.memoId);
      return;
    }
    const userToggleEditBtn = event.target.closest('.user-toggle-edit-btn');
    if (userToggleEditBtn) {
      event.stopPropagation();
      const uid = Number(userToggleEditBtn.dataset.userId);
      editingManagedUserId = Number(editingManagedUserId) === uid ? null : uid;
      renderUserManagement();
      return;
    }
    const userCancelEditBtn = event.target.closest('.user-cancel-edit-btn');
    if (userCancelEditBtn) {
      event.stopPropagation();
      editingManagedUserId = null;
      renderUserManagement();
      return;
    }
    const userSaveBtn = event.target.closest('.user-save-btn');
    if (userSaveBtn) { event.stopPropagation(); await saveUserById(userSaveBtn.dataset.userId); return; }
    const userDeleteBtn = event.target.closest('.user-delete-btn');
    if (userDeleteBtn) { event.stopPropagation(); await deleteUserById(userDeleteBtn.dataset.userId); return; }
    const deleteBtn = event.target.closest('.task-btn-delete');
    if (deleteBtn) { event.stopPropagation(); await deleteMemoById(deleteBtn.dataset.id); return; }
    const notifItem = event.target.closest('.reminder-notif-item');
    if (notifItem && notifItem.dataset.memoId) {
      event.stopPropagation();
      closeReminderModal();
      await navigateToAndHighlightMemos([notifItem.dataset.memoId]);
      return;
    }
    const reminderCb = event.target.closest('.reminder-item-checkbox');
    if (reminderCb) {
      event.stopPropagation();
      toggleReminderSelection(reminderCb.dataset.memoId);
      return;
    }
    const reminderRow = event.target.closest('.reminder-item-row');
    if (reminderRow) {
      event.stopPropagation();
      closeReminderModal();
      await openMemoModal(reminderRow.dataset.memoId);
      return;
    }
    const quickAddBtn = event.target.closest('.day-add');
    if (quickAddBtn) {
      event.stopPropagation();
      await openMemoModal(null, quickAddBtn.dataset.date);
      return;
    }
    const emptyState = event.target.closest('#dailyDetailList .empty-state');
    if (emptyState) {
      event.stopPropagation();
      openDetailedMemoFromDaily();
      return;
    }
    const countBadge = event.target.closest('.memo-count');
    if (countBadge) {
      event.stopPropagation();
      const parentDay = countBadge.closest('.calendar-day[data-date]');
      if (parentDay) {
        openDailyDetailModal(parentDay.dataset.date);
        return;
      }
    }
    const day = event.target.closest('.calendar-day[data-date]');
    if (day) {
      const targetDate = day.dataset.date;
      if (window.matchMedia?.('(max-width: 768px)').matches) {
        state.selectedAgendaDate = targetDate;
        renderMobileAgenda();
        const agenda = $('mobileAgenda');
        if (agenda) {
          agenda.scrollIntoView({ behavior: 'smooth', block: 'start' });
          agenda.classList.remove('agenda-pulse');
          void agenda.offsetWidth;
          agenda.classList.add('agenda-pulse');
        }
        return;
      }
      const key = typeof targetDate === 'string' ? targetDate : dateKey(targetDate);
      const dayMemos = getCalendarGridMemos().filter((memo) => memo.date === key);
      // 当天尚无备忘录时，直接自动展开“添加详细备忘录”弹窗
      if (dayMemos.length === 0) {
        await openMemoModal(null, targetDate);
        return;
      }
      openDailyDetailModal(targetDate);
      return;
    }
    const complete = event.target.closest('.complete-all-btn');
    if (complete && !complete.disabled && !complete.classList.contains('all-completed') && !complete.classList.contains('empty-disabled')) {
      await completeAllMemosForMonth(complete.dataset.month);
    }
  });
}

function readReminderSettings() {
  const defaults = { checkInterval: 5, advanceMinutes: 60, sound: true, desktop: false, scope: 'mine', includeWeeklyPlans: false };
  try {
    const saved = JSON.parse(localStorage.getItem(reminderSettingsKey) || '{}');
    return {
      checkInterval: Math.max(1, Number(saved.checkInterval || defaults.checkInterval)),
      advanceMinutes: Math.max(0, Number(saved.advanceMinutes ?? defaults.advanceMinutes)),
      sound: saved.sound !== false,
      desktop: Boolean(saved.desktop),
      scope: saved.scope === 'all' ? 'all' : 'mine',
      includeWeeklyPlans: Boolean(saved.includeWeeklyPlans)
    };
  } catch (_) {
    return defaults;
  }
}

function saveReminderSettingsLocal(settings) {
  localStorage.setItem(reminderSettingsKey, JSON.stringify(settings));
}

function reminderFiredStorageKey() {
  return reminderFiredKeyPrefix + ':' + (state.user?.id || 'anonymous');
}

function readReminderFiredState() {
  try {
    const parsed = JSON.parse(localStorage.getItem(reminderFiredStorageKey()) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    return {};
  }
}

function writeReminderFiredState(fired) {
  const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
  const compact = {};
  Object.entries(fired || {}).forEach(([key, timestamp]) => {
    if (Number(timestamp) >= cutoff) compact[key] = Number(timestamp);
  });
  localStorage.setItem(reminderFiredStorageKey(), JSON.stringify(compact));
}

function desktopNotificationAvailable() {
  return Boolean(window.isSecureContext && 'Notification' in window);
}

function updateDesktopNotificationStatus() {
  const status = $('desktopNotificationStatus');
  if (!status) return;
  if (!window.isSecureContext) {
    status.textContent = '当前为 HTTP 地址：浏览器会限制系统级通知，已自动使用页面提醒 + 声音；以后切到 HTTPS 可直接启用系统通知。';
    status.style.color = '#b45309';
    return;
  }
  if (!('Notification' in window)) {
    status.textContent = '当前浏览器不支持系统桌面通知，将使用页面提醒 + 声音。';
    status.style.color = '#b45309';
    return;
  }
  const permission = Notification.permission;
  status.textContent = permission === 'granted'
    ? '系统桌面通知已授权。'
    : permission === 'denied'
      ? '系统桌面通知已被浏览器禁止，请在站点权限中重新开启。'
      : '保存设置时会请求浏览器通知权限。';
  status.style.color = permission === 'granted' ? '#15803d' : '#64748b';
}

function syncReminderSettingsForm() {
  const settings = readReminderSettings();
  if ($('reminderCheckInterval')) $('reminderCheckInterval').value = String(settings.checkInterval);
  if ($('reminderAdvanceTime')) $('reminderAdvanceTime').value = String(settings.advanceMinutes);
  if ($('enableSoundReminder')) $('enableSoundReminder').checked = settings.sound;
  if ($('enableDesktopNotification')) $('enableDesktopNotification').checked = settings.desktop;
  if ($('reminderScope')) $('reminderScope').value = settings.scope;
  if ($('reminderIncludeWeeklyPlans')) $('reminderIncludeWeeklyPlans').checked = settings.includeWeeklyPlans;
  if ($('reminderScopeField')) $('reminderScopeField').style.display = canManageWorkspace() ? 'flex' : 'none';
  updateDesktopNotificationStatus();
}

async function ensureDesktopNotificationPermission() {
  if (!desktopNotificationAvailable()) return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  try {
    return (await Notification.requestPermission()) === 'granted';
  } catch (_) {
    return false;
  }
}

function playReminderSound() {
  try {
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextCtor) return;
    const context = new AudioContextCtor();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(880, context.currentTime);
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.32);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.34);
    oscillator.addEventListener('ended', () => context.close().catch(() => {}), { once: true });
  } catch (_) {}
}

function reminderDueText(memo, now = Date.now()) {
  const due = new Date(memo.dueTime);
  const dueMs = due.getTime();
  if (Number.isNaN(dueMs)) return '';
  const delta = dueMs - now;
  const absMinutes = Math.max(1, Math.round(Math.abs(delta) / 60000));
  let distance;
  if (absMinutes >= 1440) distance = Math.floor(absMinutes / 1440) + ' 天';
  else if (absMinutes >= 60) distance = Math.floor(absMinutes / 60) + ' 小时 ' + (absMinutes % 60) + ' 分';
  else distance = absMinutes + ' 分钟';
  return delta < 0 ? '已逾期 ' + distance : '还有 ' + distance + ' 到期';
}

function showSystemReminderNotification(title, body, onClick) {
  if (!desktopNotificationAvailable() || Notification.permission !== 'granted') return false;
  try {
    const notification = new Notification(title, {
      body,
      tag: 'work-calendar-' + Date.now(),
      renotify: true
    });
    notification.onclick = () => {
      try { window.focus(); } catch (_) {}
      if (typeof onClick === 'function') onClick();
      notification.close();
    };
    return true;
  } catch (_) {
    return false;
  }
}

function reminderFireSignature(memo, settings) {
  return String(memo.id) + ':' + (memo.dueTime || '') + ':' + settings.advanceMinutes;
}

function dispatchPendingDueReminders() {
  if (!state.token || !Array.isArray(state.reminders) || !state.reminders.length) return;
  const settings = readReminderSettings();
  const now = Date.now();
  const advanceMs = settings.advanceMinutes * 60 * 1000;
  const fired = readReminderFiredState();
  const pending = [];

  for (const memo of state.reminders) {
    if (!memo?.id || memo.completed || !memo.dueTime) continue;
    if (memo.planKind === 'plan' && !settings.includeWeeklyPlans) continue;
    if (settings.scope !== 'all' && Number(memo.ownerId) !== Number(state.user?.id)) continue;
    const dueMs = new Date(memo.dueTime).getTime();
    if (Number.isNaN(dueMs) || now < dueMs - advanceMs) continue;
    const signature = reminderFireSignature(memo, settings);
    if (fired[signature]) continue;
    pending.push({ memo, signature });
  }

  if (!pending.length) return;

  pending.forEach(({ signature }) => { fired[signature] = now; });
  writeReminderFiredState(fired);
  if (settings.sound) playReminderSound();

  if (pending.length > 3) {
    const first = pending[0].memo;
    const body = first.title + (pending.length > 1 ? ' 等 ' + pending.length + ' 项' : '') + '已到提醒时间，请及时处理。';
    showGlobalToast('🔔 ' + pending.length + ' 项工作事项已到提醒时间', 'info');
    if (settings.desktop) {
      showSystemReminderNotification('工作事项提醒 · ' + pending.length + ' 项', body, () => showReminderModal());
    }
    return;
  }

  pending.forEach(({ memo }) => {
    const dueText = reminderDueText(memo, now);
    const ownerText = memo.ownerName && canManageWorkspace() ? ' · ' + memo.ownerName : '';
    showGlobalToast('🔔 ' + memo.title + ownerText + '：' + dueText, 'info');
    if (settings.desktop) {
      const due = new Date(memo.dueTime);
      const dueLabel = Number.isNaN(due.getTime())
        ? ''
        : due.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
      showSystemReminderNotification(
        '工作事项提醒',
        memo.title + ownerText + '\n' + dueText + (dueLabel ? ' · 截止 ' + dueLabel : ''),
        () => navigateToAndHighlightMemos([memo.id])
      );
    }
  });
}

async function checkDueRemindersNow() {
  if (!state.token || state.dueReminderCheckBusy) return;
  state.dueReminderCheckBusy = true;
  try {
    await loadReminders();
    dispatchPendingDueReminders();
  } catch (error) {
    console.warn('事项到期提醒检查失败', error);
  } finally {
    state.dueReminderCheckBusy = false;
  }
}

function stopDueReminderTimer() {
  if (state.dueReminderTimer) window.clearInterval(state.dueReminderTimer);
  state.dueReminderTimer = null;
  state.dueReminderCheckBusy = false;
}

function startDueReminderTimer() {
  stopDueReminderTimer();
  const intervalMinutes = Math.max(1, readReminderSettings().checkInterval);
  state.dueReminderTimer = window.setInterval(checkDueRemindersNow, intervalMinutes * 60 * 1000);
}

async function saveReminderSettingsFromPanel({ silent = false } = {}) {
  const settings = {
    checkInterval: Math.max(1, Number($('reminderCheckInterval')?.value || 5)),
    advanceMinutes: Math.max(0, Number($('reminderAdvanceTime')?.value || 0)),
    sound: Boolean($('enableSoundReminder')?.checked),
    desktop: Boolean($('enableDesktopNotification')?.checked),
    scope: $('reminderScope')?.value === 'all' && canManageWorkspace() ? 'all' : 'mine',
    includeWeeklyPlans: Boolean($('reminderIncludeWeeklyPlans')?.checked)
  };
  saveReminderSettingsLocal(settings);

  let systemEnabled = false;
  if (settings.desktop) systemEnabled = await ensureDesktopNotificationPermission();
  updateDesktopNotificationStatus();
  updateReminderBadge();
  startDueReminderTimer();
  dispatchPendingDueReminders();
  const timeStr = new Date().toTimeString().slice(0, 8);
  if ($('functionsReminderSaveStatus')) {
    $('functionsReminderSaveStatus').textContent = `已自动保存 · ${timeStr}`;
  }

  if (settings.desktop && !systemEnabled) {
    showGlobalToast('提醒偏好已生效；当前浏览器环境将使用页面提醒与声音。', 'info');
  } else if (!silent) {
    showGlobalToast('提醒设置已保存', 'success');
  }
}

async function changeSelfPasswordFromSettings() {
  if (!state.user) return;
  const oldPassword = $('selfOldPassword')?.value || '';
  const newPassword = $('selfNewPassword')?.value.trim() || '';
  if (!oldPassword || !newPassword) {
    setOperationFeedback('selfPasswordFeedback', '请输入原密码和新密码');
    return;
  }
  if (newPassword.length < 4) {
    setOperationFeedback('selfPasswordFeedback', '新密码至少需要 4 位');
    return;
  }
  const btn = $('saveSelfPasswordBtn');
  if (btn) btn.disabled = true;
  setOperationFeedback('selfPasswordFeedback', '');
  try {
    await request('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({
        username: state.user.username,
        oldPassword,
        newPassword
      })
    });
    if ($('selfOldPassword')) $('selfOldPassword').value = '';
    if ($('selfNewPassword')) $('selfNewPassword').value = '';
    showGlobalToast('登录密码已成功更新', 'success');
  } catch (error) {
    setOperationFeedback('selfPasswordFeedback', error.message || '密码修改失败');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function testReminderFromPanel() {
  const settings = {
    ...readReminderSettings(),
    sound: Boolean($('enableSoundReminder')?.checked),
    desktop: Boolean($('enableDesktopNotification')?.checked),
    scope: $('reminderScope')?.value === 'all' && canManageWorkspace() ? 'all' : 'mine',
    includeWeeklyPlans: Boolean($('reminderIncludeWeeklyPlans')?.checked)
  };
  if (settings.sound) playReminderSound();
  showGlobalToast('🔔 测试提醒：事项提醒功能正常', 'info');

  if (settings.desktop) {
    const granted = await ensureDesktopNotificationPermission();
    updateDesktopNotificationStatus();
    if (granted) {
      showSystemReminderNotification('工作事项测试提醒', '桌面通知已正常启用。', () => {
        window.focus();
      });
    } else {
      showGlobalToast('当前 HTTP/浏览器环境无法显示系统级通知，页面提醒仍正常。', 'info');
    }
  }
}

function initReminderSettings() {
  syncReminderSettingsForm();
  $('saveReminderSettings')?.addEventListener('click', () => saveReminderSettingsFromPanel({ silent: false }));
  $('testReminder')?.addEventListener('click', testReminderFromPanel);
  ['reminderScope', 'reminderCheckInterval', 'reminderAdvanceTime', 'enableSoundReminder', 'enableDesktopNotification', 'reminderIncludeWeeklyPlans']
    .forEach((id) => {
      $(id)?.addEventListener('change', () => {
        void saveReminderSettingsFromPanel({ silent: true });
      });
    });
  $('settingsOpenAvatarBtn')?.addEventListener('click', () => {
    closeFunctionsModal();
    openAvatarProfile();
  });
  $('saveSelfPasswordBtn')?.addEventListener('click', changeSelfPasswordFromSettings);
  $('userManageSearchInput')?.addEventListener('input', (e) => {
    userManageSearchQuery = e.target.value || '';
    renderUserManagement();
  });
  $('toggleAddUserFormBtn')?.addEventListener('click', () => {
    const panel = $('addUserPanel');
    if (!panel) return;
    panel.hidden = !panel.hidden;
    setOperationFeedback('addUserFeedback', '');
    if (!panel.hidden) $('newUserName')?.focus();
  });
  $('cancelAddUserBtn')?.addEventListener('click', () => {
    if ($('addUserPanel')) $('addUserPanel').hidden = true;
    setOperationFeedback('addUserFeedback', '');
  });
  $('submitAddUserBtn')?.addEventListener('click', createNewUserFromPanel);
}

function patchStaticText() {
  const dataText = document.querySelector('#dataManagementTab .fn-subtext, #dataManagementTab > p');
  if (dataText) dataText.textContent = '服务器版数据保存在 PostgreSQL 中，管理员可导出 Excel；JSON 导出仅用于备份当前可见记录。';
  initReminderSettings();
}

function addTablerIcon(element, name) {
  if (!element || element.querySelector(':scope > .tabler-icon')) return;
  const icon = document.createElement('span');
  icon.className = 'tabler-icon';
  icon.dataset.icon = name;
  icon.setAttribute('aria-hidden', 'true');
  element.prepend(icon);
  element.classList.add('tabler-decorated');
}

function decorateTablerUI() {
  // The local HTML generator can still produce the older topbar position.
  // Keep the calendar navigation in the calendar region in either layout.
  const calendarNavigation = $('calendarNavigation');
  const calendarContainer = document.querySelector('.calendar-container');
  if (calendarNavigation && calendarContainer && !calendarContainer.contains(calendarNavigation)) {
    let navWrap = calendarContainer.querySelector('.calendar-nav-wrap');
    if (!navWrap) {
      navWrap = document.createElement('div');
      navWrap.className = 'calendar-nav-wrap';
      calendarContainer.prepend(navWrap);
    }
    navWrap.append(calendarNavigation);
    calendarNavigation.classList.remove('topbar-nav');
    calendarNavigation.classList.add('calendar-main-nav');
  }
  $('appTopbar')?.classList.add('card');
  const toolbarButtons = document.querySelector('.toolbar-buttons');
  let more = $('toolbarMore');
  if (toolbarButtons && !more) {
    more = document.createElement('details');
    more.id = 'toolbarMore';
    more.className = 'toolbar-more';
    const summary = document.createElement('summary');
    summary.className = 'toolbar-btn toolbar-btn-primary btn btn-primary toolbar-more-trigger';
    summary.innerHTML = '<span class="tabler-icon" data-icon="database" aria-hidden="true"></span><span>数据操作</span><span class="toolbar-more-caret"><svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg></span>';
    more.append(summary);
    const menu = document.createElement('div');
    menu.className = 'toolbar-more-menu';
    ['toolbarExport', 'toolbarImport'].forEach((id) => {
      const button = $(id);
      if (button) {
        button.classList.add('toolbar-more-item');
        menu.append(button);
      }
    });
    more.append(menu);
    toolbarButtons.append(more);

    // 动态同步父级容器层叠权重
    more.addEventListener('toggle', () => {
      more.closest('.workspace-subbar')?.classList.toggle('has-open-menu', more.open);
    });

    // 点击外部自动收起下拉
    document.addEventListener('click', (e) => {
      const el = $('toolbarMore');
      if (el && el.open && !el.contains(e.target)) {
        el.open = false;
        el.closest('.workspace-subbar')?.classList.remove('has-open-menu');
      }
    });

    // 点击菜单内按钮后自动收起下拉
    menu.addEventListener('click', (e) => {
      if (e.target.closest('button, .toolbar-btn')) {
        const el = $('toolbarMore');
        if (el) {
          el.open = false;
          el.closest('.workspace-subbar')?.classList.remove('has-open-menu');
        }
      }
    });
  } else if (more) {
    const summary = more.querySelector('summary');
    if (summary && !summary.classList.contains('toolbar-more-trigger')) {
      summary.className = 'toolbar-btn toolbar-btn-primary btn btn-primary toolbar-more-trigger';
      summary.innerHTML = '<span class="tabler-icon" data-icon="database" aria-hidden="true"></span><span>数据操作</span><span class="toolbar-more-caret"><svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg></span>';
    }
  }
  ['toolbarPublish', 'toolbarDashboard', 'toolbarExport'].forEach((id) => {
    const el = $(id);
    if (!el || el.closest('.app-sidebar')) return;
    el.classList.remove('toolbar-btn-primary', 'toolbar-btn-success', 'btn-primary', 'btn-success');
    el.classList.add('toolbar-btn-secondary');
  });
  const grid = $('multiMonthCalendar');
  if (grid && !$('mobileAgenda')) {
    const agenda = document.createElement('section');
    agenda.id = 'mobileAgenda';
    agenda.className = 'mobile-agenda card';
    agenda.setAttribute('aria-label', '所选日期的事项');
    grid.insertAdjacentElement('afterend', agenda);
  }
  $('topbarUserBadge')?.classList.add('badge');
  $('serverMemberSelect')?.classList.add('form-select');
  $('monthCountSelect')?.classList.add('form-select');
  $('searchInput')?.classList.add('form-control');
  $('searchInput')?.setAttribute('aria-label', '搜索备忘录');
  $('quickMemoTitle')?.setAttribute('aria-label', '快速添加备忘录标题');
  ['searchInput', 'memoTitle', 'taskTitle', 'quickMemoTitle'].forEach((id) => $(id)?.setAttribute('autocomplete', 'off'));
  $('memoForm')?.setAttribute('autocomplete', 'off');
  const searchContainer = document.querySelector('.search-container');
  if (searchContainer) {
    searchContainer.classList.add('tabler-search');
    if (!searchContainer.querySelector(':scope > .tabler-icon')) {
      const searchIcon = document.createElement('span');
      searchIcon.className = 'tabler-icon';
      searchIcon.dataset.icon = 'search';
      searchIcon.setAttribute('aria-hidden', 'true');
      searchContainer.prepend(searchIcon);
    }
  }

  const buttons = [
    ['prevMonth', 'chevron-left', 'btn', 'btn-icon'],
    ['nextMonth', 'chevron-right', 'btn', 'btn-icon'],
    ['goTodayBtn', 'calendar', 'btn', 'btn-primary'],
    ['themeToggleBtn', null, 'btn', 'btn-icon'],
    ['serverLogout', 'logout', 'btn'],
    ['toolbarPublish', 'send', 'btn', 'btn-outline-secondary'],
    ['toolbarDashboard', 'chart-bar', 'btn', 'btn-outline-secondary'],
    ['toolbarExport', 'file-spreadsheet', 'btn', 'btn-outline-secondary'],
    ['toolbarImport', 'upload', 'btn', 'btn-outline-secondary'],
    ['calendarPrevMonth', 'chevron-left', 'btn', 'btn-icon'],
    ['calendarNextMonth', 'chevron-right', 'btn', 'btn-icon'],
    ['floatingReminder', 'bell', 'btn', 'btn-icon'],
    ['floatingFunctions', 'settings', 'btn', 'btn-icon'],
    ['quickAddMemo', 'plus', 'btn', 'btn-primary'],
    ['addNewMemoBtn', 'plus', 'btn', 'btn-primary']
  ];
  buttons.forEach(([id, icon, ...classes]) => {
    const button = $(id);
    if (!button) return;
    if (button.closest('.app-sidebar')) {
      // 保持侧边栏专属导航按钮原有设计与图标，不注入通用卡片按钮样式
      return;
    }
    button.classList.add(...classes);
    if (icon) addTablerIcon(button, icon);
  });

  document.querySelectorAll('#dashboardPage .dashboard-card').forEach((card) => card.classList.add('card'));
  document.querySelectorAll('#dashboardPage .dashboard-card-title').forEach((header) => header.classList.add('card-header'));
  ['memoModal', 'functionsModal', 'dailyDetailModal', 'reminderModal'].forEach((id) => {
    const modal = $(id);
    const title = modal?.querySelector(':is(.modal-title, .reminder-title)');
    if (modal && title) {
      title.id = `${id}Title`;
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-labelledby', title.id);
    }
    modal?.querySelector(':is(.modal-content, .reminder-content)')?.classList.add('card');
    modal?.querySelector(':is(.modal-header, .reminder-header)')?.classList.add('card-header');
    modal?.querySelector(':is(.modal-body, .reminder-body)')?.classList.add('card-body');
    modal?.querySelector(':is(.modal-footer, .reminder-actions)')?.classList.add('card-footer');
    modal?.querySelectorAll('.form-group > label').forEach((label) => label.classList.add('form-label'));
  });
  [['closeMemoModal', '关闭备忘录编辑'], ['closeFunctionsModal', '关闭功能面板'],
    ['closeDailyDetailModal', '关闭每日详情'], ['closeReminderModal', '关闭提醒中心']]
    .forEach(([id, label]) => {
      $(id)?.setAttribute('aria-label', label);
      $(id)?.setAttribute('type', 'button');
    });
  const memoFooter = document.querySelector('#memoModal .modal-footer');
  if (memoFooter && !$('memoSaveFeedback')) {
    const feedback = document.createElement('div');
    feedback.id = 'memoSaveFeedback';
    feedback.className = 'operation-feedback';
    feedback.setAttribute('role', 'alert');
    feedback.hidden = true;
    memoFooter.prepend(feedback);
  }
  const publishButton = $('publishTask');
  if (publishButton && !$('taskPublishFeedback')) {
    const feedback = document.createElement('div');
    feedback.id = 'taskPublishFeedback';
    feedback.className = 'operation-feedback';
    feedback.setAttribute('role', 'alert');
    feedback.hidden = true;
    publishButton.before(feedback);
  }
  document.querySelector('#reminderModal .reminder-section-title span')?.replaceChildren('未完成事项');
  if ($('markAllAsRead')) $('markAllAsRead').innerHTML = '<i class="fas fa-check"></i> 关闭提醒中心';
  if ($('autoCloseReminder')) $('autoCloseReminder').checked = localStorage.getItem('calendarReminderAutoClose') === '1';
  document.querySelectorAll('select').forEach((s) => s.classList.add('form-select'));
  $('quickMemoTitle')?.classList.add('form-control');
  document.querySelector('#dailyDetailModal .daily-quick-add-box')?.classList.add('card');
  $('markdownPreview')?.classList.add('card');
  document.querySelectorAll('#functionsModal :is(.task-publish-info, .export-info, .data-stats-card, .excel-export-panel)')
    .forEach((card) => card.classList.add('card'));

  const modal = $('functionsModal');
  if (!modal) return;
  modal.querySelector('.tabs')?.classList.add('nav', 'nav-pills');
  modal.querySelector('#taskAssigneeSummary')?.classList.add('badge', 'bg-blue-lt');
  modal.querySelectorAll('.tabs .tab[data-tab]').forEach((tab) => {
    const panel = $(`${tab.dataset.tab}Tab`);
    panel?.setAttribute('role', 'tabpanel');
    panel?.setAttribute('aria-labelledby', tab.id);
    tab.classList.add('nav-link');
    if (tab.querySelector('.tabler-icon')) return;
    const icon = document.createElement('span');
    icon.className = 'tabler-icon';
    icon.setAttribute('aria-hidden', 'true');
    tab.prepend(icon);
  });
}

function initSystemThemeListener() {
  if (!window.matchMedia) return;
  const mql = window.matchMedia('(prefers-color-scheme: dark)');
  const handleSysChange = () => {
    if (state.themePreference === 'system') {
      applyTheme('system');
    }
  };
  if (mql.addEventListener) {
    mql.addEventListener('change', handleSysChange);
  } else if (mql.addListener) {
    mql.addListener(handleSysChange);
  }
}

function initSidebarLayout() {
  const sidebar = $('appSidebar');
  const toggleBtn = $('sidebarToggle');
  const backdrop = $('sidebarBackdrop');
  if (!sidebar) return;

  const updateToggleState = (isCollapsed) => {
    toggleBtn?.classList.toggle('is-collapsed', isCollapsed);
    toggleBtn?.setAttribute('title', isCollapsed ? '展开侧栏' : '收起侧栏');
    toggleBtn?.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
  };

  const closeMobileSidebar = () => {
    sidebar.classList.remove('mobile-open');
    backdrop?.classList.remove('active');
    updateToggleState(true);
  };

  // 恢复之前持久化的桌面端折叠状态
  if (window.innerWidth > 768) {
    const isCollapsed = localStorage.getItem('sidebar_collapsed') === 'true';
    if (isCollapsed) {
      sidebar.classList.add('collapsed');
      updateToggleState(true);
    } else {
      updateToggleState(false);
    }
  } else {
    updateToggleState(true);
  }

  // 顶部折叠/展开按钮交互
  toggleBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (window.innerWidth <= 768) {
      const isOpen = sidebar.classList.toggle('mobile-open');
      backdrop?.classList.toggle('active', isOpen);
      updateToggleState(!isOpen);
    } else {
      const isCollapsed = sidebar.classList.toggle('collapsed');
      localStorage.setItem('sidebar_collapsed', isCollapsed);
      updateToggleState(isCollapsed);
    }
  });

  // 移动端点击背景遮罩、关闭按钮或外部区域自动收起
  backdrop?.addEventListener('click', closeMobileSidebar);
  $('sidebarCloseBtn')?.addEventListener('click', closeMobileSidebar);
  document.addEventListener('click', (e) => {
    if (window.innerWidth <= 768 && sidebar.classList.contains('mobile-open')) {
      if (!sidebar.contains(e.target) && !toggleBtn?.contains(e.target)) {
        closeMobileSidebar();
      }
    }
  });

  window.addEventListener('resize', () => {
    if (window.innerWidth > 768) {
      const isCollapsed = sidebar.classList.contains('collapsed');
      updateToggleState(isCollapsed);
    } else {
      const isOpen = sidebar.classList.contains('mobile-open');
      updateToggleState(!isOpen);
    }
  }, { passive: true });

  // 侧边栏专属导航交互绑定
  $('navCalendar')?.addEventListener('click', () => {
    if (state.activeView === 'weeklyPlan') {
      closeWeeklyPlanPage();
    } else if (state.activeView === 'dashboard') {
      closeDashboardPage();
    } else {
      state.activeView = 'calendar';
      applyMainView();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    if (window.innerWidth <= 768) closeMobileSidebar();
  });

  $('navWeeklyPlan')?.addEventListener('click', () => {
    openWeeklyPlanPage();
    if (window.innerWidth <= 768) closeMobileSidebar();
  });

  $('sidebarLogoLink')?.addEventListener('click', () => {
    if (state.activeView === 'weeklyPlan') {
      closeWeeklyPlanPage();
    } else if (state.activeView === 'dashboard') {
      closeDashboardPage();
    } else {
      state.activeView = 'calendar';
      applyMainView();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    if (window.innerWidth <= 768) closeMobileSidebar();
  });

  $('navDataManagement')?.addEventListener('click', () => {
    openFunctionsModal('dataManagement');
    if (window.innerWidth <= 768) closeMobileSidebar();
  });

  $('navSettings')?.addEventListener('click', () => {
    openFunctionsModal('reminderSettings');
    if (window.innerWidth <= 768) closeMobileSidebar();
  });

  $('toolbarStaffExport')?.addEventListener('click', () => {
    exportStaffCalendarExcel();
    if (window.innerWidth <= 768) closeMobileSidebar();
  });

  // 移动端点击侧边栏任意功能或操作项自动收起抽屉（深浅色主题切换保留便于对比）
  sidebar.querySelectorAll('.sidebar-nav .nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.id !== 'themeToggleBtn' && window.innerWidth <= 768) {
        closeMobileSidebar();
      }
    });
  });
}

injectServerCss();
decorateTablerUI();
initSystemThemeListener();
initSidebarLayout();
initEventListeners();
initEditorDrafts();
initCustomDropdowns();
initMemoDatePicker();
initMemoDuePicker();
initMemoHoverTooltip();
initCollapsedSidebarTooltips();
patchStaticText();
// 手机端刷新时由工作台初始化决定起点，避免浏览器恢复到上次浏览的中段。
if (window.innerWidth <= 768 && 'scrollRestoration' in history) {
  history.scrollRestoration = 'manual';
}
// 事项提醒后台心跳轮询与标签页聚焦激活
window.addEventListener('focus', () => { if (state.token) checkEngineerNotifications(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.token) checkEngineerNotifications(); });
window.setInterval(() => { if (!document.hidden && state.token) checkEngineerNotifications({ fromTimer: true }); }, 8000);

restoreSession();
