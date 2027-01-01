// SuperRevibe Integrated Frontend (Vanilla ES Module, zero build step).
// Talks directly to the same-origin /api/v1 backend with HttpOnly refresh cookies.

const API = '/api/v1';

const state = {
  accessToken: null,
  user: null,
  courses: [],
  filter: 'All',
  search: '',
  currentCourse: null,
  currentCourseTab: 'curriculum',
  currentLesson: null,
  currentDashTab: 'learning',
  unreadCount: 0,
};

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toast(message, kind = '') {
  const stack = document.getElementById('toastStack');
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function formatDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function hasRole(role) {
  return Boolean(state.user?.roles?.includes(role));
}

async function refreshSession() {
  try {
    const res = await fetch(`${API}/auth/refresh`, { method: 'POST', credentials: 'include' });
    if (!res.ok) {
      state.accessToken = null;
      state.user = null;
      return false;
    }
    const payload = await res.json();
    state.accessToken = payload.data.accessToken;
    state.user = payload.data.user;
    return true;
  } catch {
    return false;
  }
}

async function apiFetch(path, options = {}, retried = false) {
  const isFormData = options.body instanceof FormData;
  const headers = {
    ...(isFormData || !options.body ? {} : { 'Content-Type': 'application/json' }),
    ...(state.accessToken ? { Authorization: `Bearer ${state.accessToken}` } : {}),
    ...options.headers,
  };

  const res = await fetch(`${API}${path}`, {
    ...options,
    credentials: 'include',
    headers,
  });

  if (res.status === 401 && !retried && !path.startsWith('/auth/login') && !path.startsWith('/auth/refresh')) {
    const ok = await refreshSession();
    if (ok) {
      renderNavAuth();
      return apiFetch(path, options, true);
    }
  }

  let body = null;
  try {
    body = await res.json();
  } catch {
    body = { success: false, message: 'Unexpected server response' };
  }

  if (!res.ok || body.success === false) {
    const err = new Error(body.message || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = body.error?.code;
    throw err;
  }
  return body;
}

function openModal(id) {
  document.getElementById(id).classList.add('show');
  document.body.style.overflow = 'hidden';
}

function closeModal(id) {
  document.getElementById(id).classList.remove('show');
  const anyOpen = document.querySelector('.modal-backdrop.show');
  if (!anyOpen) document.body.style.overflow = '';
}

function setAuthNotice(message, kind = '') {
  const notice = document.getElementById('authNotice');
  notice.textContent = message;
  notice.className = `auth-notice show ${kind}`;
}

function clearAuthNotice() {
  const notice = document.getElementById('authNotice');
  notice.textContent = '';
  notice.className = 'auth-notice';
}

function setAuthMode(mode) {
  const isRegister = mode === 'register';
  document.getElementById('loginForm').hidden = isRegister;
  document.getElementById('registerForm').hidden = !isRegister;
  document.querySelectorAll('[data-auth-tab]').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.authTab === mode);
  });
  document.getElementById('authTitle').textContent = isRegister ? 'Create your account' : 'Welcome back!';
  document.getElementById('authSubtitle').textContent = isRegister
    ? 'Join SuperRevibe and start learning.'
    : 'Log in to continue your learning journey.';
  clearAuthNotice();
}

function openAuth(mode = 'login') {
  setAuthMode(mode);
  openModal('authBackdrop');
}

function renderNavAuth() {
  const guest = document.getElementById('guestActions');
  const userBox = document.getElementById('userActions');
  const chip = document.getElementById('userChip');
  const badge = document.getElementById('notifBadge');

  if (state.user) {
    guest.hidden = true;
    userBox.hidden = false;
    chip.textContent = `${state.user.name} (${state.user.roles.join(', ')})`;
    badge.hidden = state.unreadCount <= 0;
    badge.textContent = String(state.unreadCount);
  } else {
    guest.hidden = false;
    userBox.hidden = true;
    badge.hidden = true;
  }
}

async function fetchUnreadCount() {
  if (!state.user) {
    state.unreadCount = 0;
    renderNavAuth();
    return;
  }
  try {
    const res = await apiFetch('/notifications?limit=1&unreadOnly=true');
    state.unreadCount = res.unreadCount ?? 0;
    renderNavAuth();
  } catch {
    // Non-blocking badge update.
  }
}

// ============================================================
// Course Catalog
// ============================================================

function courseEmoji(course) {
  const title = (course.title || '').toLowerCase();
  if (title.includes('git')) return '🔀';
  if (title.includes('database') || title.includes('sql')) return '🗄️';
  if (title.includes('network')) return '🌐';
  if (title.includes('test') || title.includes('qa')) return '🧪';
  if (title.includes('web')) return '🚀';
  return course.type === 'ACADEMIC' ? '⌨️' : '🧩';
}

async function loadCourses() {
  const grid = document.getElementById('courseGrid');
  const note = document.getElementById('courseCountNote');
  const params = new URLSearchParams({ limit: '50', sort: 'newest' });
  if (state.search.trim()) params.set('q', state.search.trim());
  if (state.filter === 'SKILL') params.set('type', 'SKILL');
  if (state.filter === 'FREE') params.set('isFree', 'true');

  try {
    const res = await apiFetch(`/courses?${params.toString()}`);
    let list = res.data || [];
    if (state.filter === 'CSE' || state.filter === 'SWE') {
      list = list.filter(
        (c) => c.department?.code === state.filter || c.title.toUpperCase().includes(state.filter),
      );
    }
    state.courses = list;

    if (!list.length) {
      grid.innerHTML = '<div class="empty-state">No published courses match your filter yet.</div>';
      note.textContent = '';
      return;
    }

    grid.innerHTML = list
      .map((c) => {
        const tagParts = [];
        if (c.department?.code) tagParts.push(c.department.code);
        else tagParts.push(c.type);
        if (c.category?.name) tagParts.push(c.category.name);
        const instructor = c.instructors?.[0]?.name || 'SuperRevibe Faculty';
        const priceLabel = c.isFree ? 'Free' : `৳${c.priceBdt}`;
        return `
          <article class="course" data-course-slug="${esc(c.slug)}">
            <div class="course-cover">
              <span>${courseEmoji(c)}</span>
              <span class="badge ${c.isFree ? 'badge-ok' : 'badge-brand'}">${esc(priceLabel)}</span>
            </div>
            <div class="course-body">
              <span class="course-tag">${esc(tagParts.join(' · '))}</span>
              <h3>${esc(c.title)}</h3>
              <p>${esc(c.description || `Taught by ${instructor}. Click to inspect lessons and enroll.`)}</p>
              <div class="course-meta">
                <span>${esc(instructor)}</span>
                <span class="price-pill ${c.isFree ? 'free' : ''}">View course →</span>
              </div>
            </div>
          </article>`;
      })
      .join('');

    note.textContent = `Showing ${list.length} live published course(s) from PostgreSQL.`;

    grid.querySelectorAll('[data-course-slug]').forEach((card) => {
      card.addEventListener('click', () => openCourseModal(card.dataset.courseSlug));
    });
  } catch (err) {
    grid.innerHTML = `<div class="empty-state">Could not load courses: ${esc(err.message)}</div>`;
  }
}

// ============================================================
// Course Detail Modal (Player, Checkout, Assignments, Quizzes, Reviews)
// ============================================================

async function openCourseModal(slug) {
  const container = document.getElementById('courseModalContent');
  container.innerHTML = '<p class="muted">Loading course details...</p>';
  openModal('courseBackdrop');

  try {
    const res = await apiFetch(`/courses/${encodeURIComponent(slug)}`);
    state.currentCourse = res.data;
    state.currentCourseTab = 'curriculum';
    state.currentLesson = null;
    await renderCourseModal();
  } catch (err) {
    container.innerHTML = `<p class="auth-notice show error">${esc(err.message)}</p>`;
  }
}

async function renderCourseModal() {
  const c = state.currentCourse;
  const container = document.getElementById('courseModalContent');
  if (!c) return;

  const canAccess = Boolean(c.isEnrolled || c.canManage);
  const priceText = c.isFree ? 'Free' : `৳${c.priceBdt}`;

  let actionHtml = '';
  if (c.canManage) {
    actionHtml = `<span class="badge badge-brand">Instructor / Admin View</span>`;
  } else if (c.isEnrolled) {
    actionHtml = `<span class="badge badge-ok">✓ Enrolled</span>`;
  } else if (!state.user) {
    actionHtml = `<button class="btn btn-primary btn-sm" type="button" id="modalSignInBtn">Log in to Enroll (${esc(priceText)})</button>`;
  } else if (c.isFree) {
    actionHtml = `<button class="btn btn-success btn-sm" type="button" id="freeEnrollBtn">Enroll Free Now</button>`;
  } else {
    actionHtml = `<button class="btn btn-primary btn-sm" type="button" id="startCheckoutBtn">Buy Course (${esc(priceText)})</button>`;
  }

  const wishlistBtn = state.user
    ? `<button class="btn btn-outline btn-sm" type="button" id="toggleWishlistBtn">♡ Wishlist</button>`
    : '';

  const tabsHtml = `
    <div class="course-tabs">
      <button class="course-tab ${state.currentCourseTab === 'curriculum' ? 'active' : ''}" type="button" data-course-tab="curriculum">Curriculum</button>
      ${canAccess ? `<button class="course-tab ${state.currentCourseTab === 'assignments' ? 'active' : ''}" type="button" data-course-tab="assignments">Assignments</button>` : ''}
      ${canAccess ? `<button class="course-tab ${state.currentCourseTab === 'quizzes' ? 'active' : ''}" type="button" data-course-tab="quizzes">Quizzes</button>` : ''}
      <button class="course-tab ${state.currentCourseTab === 'reviews' ? 'active' : ''}" type="button" data-course-tab="reviews">Reviews (${c.stats?.reviewCount ?? 0})</button>
    </div>`;

  let bodyHtml = '';
  if (state.currentCourseTab === 'curriculum') {
    const playerHtml = state.currentLesson
      ? `
        <div class="video-wrap">
          ${
            state.currentLesson.youtubeEmbedUrl
              ? `<iframe src="${esc(state.currentLesson.youtubeEmbedUrl)}" title="${esc(state.currentLesson.title)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`
              : `<div class="video-placeholder"><div><h3>${esc(state.currentLesson.title)}</h3><p>No YouTube video attached to this lesson yet.</p></div></div>`
          }
        </div>
        <div class="inline-row" style="justify-content:space-between;margin-bottom:16px">
          <div>
            <strong>${esc(state.currentLesson.title)}</strong>
            <div class="muted">${esc(state.currentLesson.description || '')}</div>
          </div>
          ${
            canAccess
              ? `<button class="btn btn-success btn-sm" type="button" id="markLessonCompleteBtn" data-lesson-id="${esc(state.currentLesson.id)}">✓ Mark Complete</button>`
              : ''
          }
        </div>`
      : '';

    const sectionsHtml = (c.sections || [])
      .map(
        (sec) => `
        <div class="curriculum-section">
          <div class="curriculum-section-head">
            <span>${esc(sec.title)}</span>
            <span class="muted">${sec.lessons.length} lesson(s)</span>
          </div>
          ${sec.lessons
            .map(
              (l) => `
            <div class="lesson-row">
              <div class="lesson-row-title">
                <span>${l.isLocked ? '🔒' : '▶'}</span>
                <span>${esc(l.title)}</span>
                ${l.isPreview ? '<span class="badge badge-ok">Preview</span>' : ''}
                ${l.isLocked ? '<span class="badge badge-muted">Enrolled only</span>' : ''}
              </div>
              <div class="lesson-row-actions">
                ${
                  !l.isLocked
                    ? `<button class="btn btn-light btn-sm" type="button" data-play-lesson="${esc(l.id)}">Watch</button>`
                    : ''
                }
              </div>
            </div>`,
            )
            .join('')}
        </div>`,
      )
      .join('');

    bodyHtml = `${playerHtml}<div id="checkoutSlot"></div>${sectionsHtml || '<p class="muted">No sections published yet.</p>'}`;
  } else {
    bodyHtml = '<div id="courseTabAsync"><p class="muted">Loading...</p></div>';
  }

  container.innerHTML = `
    <div class="course-hero-bar">
      <div>
        <span class="pill">${esc(c.department?.code || c.type)}${c.semester ? ` · ${esc(c.semester.name)}` : ''}</span>
        <h2 id="courseModalTitle">${esc(c.title)}</h2>
        <p class="muted">${esc(c.description || '')}</p>
      </div>
    </div>
    <div class="course-action-box">
      <div class="inline-row">
        <span class="price-pill ${c.isFree ? 'free' : ''}" style="font-size:20px">${esc(priceText)}</span>
        <span class="muted">· ${c.stats?.enrollmentCount ?? 0} enrolled · ${c.stats?.averageRating ? `★ ${c.stats.averageRating}` : 'No ratings yet'}</span>
      </div>
      <div class="inline-row">${wishlistBtn}${actionHtml}</div>
    </div>
    ${tabsHtml}
    ${bodyHtml}`;

  container.querySelectorAll('[data-course-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.currentCourseTab = btn.dataset.courseTab;
      renderCourseModal();
    });
  });

  document.getElementById('modalSignInBtn')?.addEventListener('click', () => openAuth('login'));
  document.getElementById('freeEnrollBtn')?.addEventListener('click', async () => {
    try {
      await apiFetch(`/courses/${c.id}/enroll`, { method: 'POST' });
      toast('Enrolled successfully! You can now watch all lessons.', 'success');
      await openCourseModal(c.slug);
      await loadCourses();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  document.getElementById('toggleWishlistBtn')?.addEventListener('click', async () => {
    try {
      await apiFetch(`/wishlist/${c.id}`, { method: 'POST' });
      toast('Added to your wishlist.', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  document.getElementById('startCheckoutBtn')?.addEventListener('click', () => {
    renderCheckoutPanel(c);
  });

  container.querySelectorAll('[data-play-lesson]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const res = await apiFetch(`/lessons/${btn.dataset.playLesson}`);
        state.currentLesson = res.data;
        await renderCourseModal();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  document.getElementById('markLessonCompleteBtn')?.addEventListener('click', async (ev) => {
    try {
      await apiFetch(`/lessons/${ev.currentTarget.dataset.lessonId}/complete`, {
        method: 'POST',
        body: JSON.stringify({ completed: true }),
      });
      toast('Lesson marked complete!', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  if (state.currentCourseTab === 'assignments') await loadCourseAssignments(c.id);
  if (state.currentCourseTab === 'quizzes') await loadCourseQuizzes(c.id);
  if (state.currentCourseTab === 'reviews') await loadCourseReviews(c.id, c.isEnrolled);
}

function renderCheckoutPanel(course) {
  const slot = document.getElementById('checkoutSlot');
  if (!slot) return;
  slot.innerHTML = `
    <div class="panel-box">
      <h3 style="margin:0 0 6px">Checkout &amp; Manual Payment</h3>
      <p class="muted" style="margin:0 0 12px">1) Apply an optional coupon (e.g. <code>WELCOME10</code> or <code>CSE200</code>) and create your order. 2) Submit your bKash/Nagad/Rocket transaction ID.</p>
      <form class="stack-form" id="createOrderForm">
        <div class="inline-row">
          <input type="text" name="couponCode" placeholder="Optional coupon code" style="flex:1;min-width:180px" />
          <button class="btn btn-outline btn-sm" type="button" id="validateCouponBtn">Validate Coupon</button>
          <button class="btn btn-primary btn-sm" type="submit">Create Order (৳${esc(course.priceBdt)})</button>
        </div>
        <div id="couponFeedback" class="muted"></div>
      </form>
      <div id="paymentSlot"></div>
    </div>`;

  const form = document.getElementById('createOrderForm');
  const feedback = document.getElementById('couponFeedback');

  document.getElementById('validateCouponBtn').addEventListener('click', async () => {
    const code = form.couponCode.value.trim();
    if (!code) return (feedback.textContent = 'Enter a coupon code first.');
    try {
      const res = await apiFetch('/coupons/validate', {
        method: 'POST',
        body: JSON.stringify({ code, courseIds: [course.id] }),
      });
      feedback.textContent = `Valid! Discount: ৳${res.data.discountBdt} · New Total: ৳${res.data.totalBdt}`;
      feedback.style.color = 'var(--ok)';
    } catch (err) {
      feedback.textContent = err.message;
      feedback.style.color = 'var(--err)';
    }
  });

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      const couponCode = form.couponCode.value.trim();
      const res = await apiFetch('/orders', {
        method: 'POST',
        body: JSON.stringify({ courseIds: [course.id], ...(couponCode ? { couponCode } : {}) }),
      });
      if (res.data.autoEnrolled) {
        toast('100% discount applied — enrolled immediately!', 'success');
        await openCourseModal(course.slug);
        return;
      }
      toast(`Order created! Total: ৳${res.data.totalBdt}. Submit your payment below.`, 'success');
      renderManualPaymentForm(document.getElementById('paymentSlot'), res.data);
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

function renderManualPaymentForm(slot, order) {
  slot.innerHTML = `
    <hr style="border:0;border-top:1px solid var(--line);margin:16px 0" />
    <h4 style="margin:0 0 8px">Submit Payment Proof — Total ৳${esc(order.totalBdt)}</h4>
    <form class="stack-form" id="manualPaymentForm">
      <div class="two-col">
        <label>Method
          <select name="method" required>
            <option value="BKASH">bKash</option>
            <option value="NAGAD">Nagad</option>
            <option value="ROCKET">Rocket</option>
            <option value="BANK_TRANSFER">Bank Transfer</option>
            <option value="OTHER">Other</option>
          </select>
        </label>
        <label>Transaction ID<input type="text" name="transactionId" placeholder="e.g. BKS123456" required /></label>
      </div>
      <div class="two-col">
        <label>Sender phone (optional)<input type="tel" name="senderPhone" placeholder="017XXXXXXXX" /></label>
        <label>Payment screenshot (optional)<input type="file" name="screenshot" accept="image/png,image/jpeg,image/webp,application/pdf" /></label>
      </div>
      <button class="btn btn-primary btn-sm" type="submit">Submit for Admin Verification</button>
    </form>`;

  document.getElementById('manualPaymentForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.currentTarget;
    try {
      let screenshotKey;
      const file = f.screenshot.files?.[0];
      if (file) {
        const fd = new FormData();
        fd.append('folder', 'payments');
        fd.append('file', file);
        const up = await apiFetch('/uploads', { method: 'POST', body: fd });
        screenshotKey = up.data.storageKey;
      }
      await apiFetch('/payments', {
        method: 'POST',
        body: JSON.stringify({
          orderId: order.id,
          method: f.method.value,
          transactionId: f.transactionId.value.trim(),
          amountMinor: order.totalMinor,
          ...(f.senderPhone.value.trim() ? { senderPhone: f.senderPhone.value.trim() } : {}),
          ...(screenshotKey ? { screenshotKey } : {}),
        }),
      });
      toast('Payment submitted! An admin will review and activate enrollment.', 'success');
      slot.innerHTML = `<div class="auth-notice show success">Payment submitted for order ${esc(order.id.slice(0, 8))}…. Check Dashboard → Orders for status.</div>`;
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

async function loadCourseAssignments(courseId) {
  const el = document.getElementById('courseTabAsync');
  try {
    const res = await apiFetch(`/courses/${courseId}/assignments`);
    const list = res.data || [];
    if (!list.length) {
      el.innerHTML = '<p class="muted">No assignments posted yet.</p>';
      return;
    }
    el.innerHTML = list
      .map(
        (a) => `
      <div class="list-card">
        <div class="list-card-row">
          <div>
            <strong>${esc(a.title)}</strong>
            <div class="muted">${esc(a.instructions)}</div>
            <div class="muted">Total marks: ${esc(a.totalMarks)} · Deadline: ${esc(formatDate(a.deadline))}</div>
          </div>
          ${!state.currentCourse.canManage ? `<button class="btn btn-light btn-sm" type="button" data-open-assignment="${esc(a.id)}">Submit</button>` : ''}
        </div>
        <div id="assignSlot-${esc(a.id)}"></div>
      </div>`,
      )
      .join('');

    el.querySelectorAll('[data-open-assignment]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slot = document.getElementById(`assignSlot-${btn.dataset.openAssignment}`);
        slot.innerHTML = `
          <form class="stack-form" style="margin-top:12px" data-submit-assignment="${esc(btn.dataset.openAssignment)}">
            <label>Text response<textarea name="textResponse" rows="2" placeholder="Write notes or link..."></textarea></label>
            <label>Attach file (PDF/DOCX/ZIP/Image)<input type="file" name="files" multiple /></label>
            <button class="btn btn-primary btn-sm" type="submit">Submit Assignment</button>
          </form>`;
        slot.querySelector('form').addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const fd = new FormData();
          if (ev.currentTarget.textResponse.value.trim()) {
            fd.append('textResponse', ev.currentTarget.textResponse.value.trim());
          }
          for (const file of ev.currentTarget.files.files || []) {
            fd.append('files', file);
          }
          try {
            await apiFetch(`/assignments/${btn.dataset.openAssignment}/submit`, {
              method: 'POST',
              body: fd,
            });
            toast('Assignment submitted!', 'success');
            slot.innerHTML = '<div class="auth-notice show success">Submitted successfully!</div>';
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      });
    });
  } catch (err) {
    el.innerHTML = `<p class="auth-notice show error">${esc(err.message)}</p>`;
  }
}

async function loadCourseQuizzes(courseId) {
  const el = document.getElementById('courseTabAsync');
  try {
    const res = await apiFetch(`/courses/${courseId}/quizzes`);
    const list = res.data || [];
    if (!list.length) {
      el.innerHTML = '<p class="muted">No quizzes available yet.</p>';
      return;
    }
    el.innerHTML = list
      .map(
        (q) => `
      <div class="list-card">
        <div class="list-card-row">
          <div>
            <strong>${esc(q.title)}</strong>
            <div class="muted">${esc(q.questionCount)} questions · ${esc(q.totalMarks)} marks · Pass ${esc(q.passingPercent)}% · Max attempts: ${esc(q.maxAttempts)}</div>
          </div>
          ${!state.currentCourse.canManage ? `<button class="btn btn-primary btn-sm" type="button" data-start-quiz="${esc(q.id)}">Start Quiz</button>` : ''}
        </div>
        <div id="quizSlot-${esc(q.id)}"></div>
      </div>`,
      )
      .join('');

    el.querySelectorAll('[data-start-quiz]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const slot = document.getElementById(`quizSlot-${btn.dataset.startQuiz}`);
        try {
          const res = await apiFetch(`/quizzes/${btn.dataset.startQuiz}/attempts`, { method: 'POST' });
          const attempt = res.data;
          slot.innerHTML = `
            <form class="stack-form" style="margin-top:14px" id="quizAttemptForm-${esc(attempt.attemptId)}">
              ${attempt.questions
                .map(
                  (q, idx) => `
                <div class="quiz-question">
                  <strong>Q${idx + 1}. ${esc(q.text)} <span class="muted">(${esc(q.marks)} marks · ${q.type === 'MCQ_MULTIPLE' ? 'Multiple choice' : 'Single choice'})</span></strong>
                  ${q.options
                    .map(
                      (o) => `
                    <label class="quiz-option">
                      <input type="${q.type === 'MCQ_MULTIPLE' ? 'checkbox' : 'radio'}" name="q-${esc(q.id)}" value="${esc(o.id)}" />
                      <span>${esc(o.text)}</span>
                    </label>`,
                    )
                    .join('')}
                </div>`,
                )
                .join('')}
              <button class="btn btn-success btn-sm" type="submit">Submit Quiz for Grading</button>
            </form>`;
          slot.querySelector('form').addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const answers = attempt.questions.map((q) => {
              const checked = [...ev.currentTarget.querySelectorAll(`[name="q-${q.id}"]:checked`)];
              return { questionId: q.id, optionIds: checked.map((i) => i.value) };
            });
            try {
              const sub = await apiFetch(`/quiz-attempts/${attempt.attemptId}/submit`, {
                method: 'POST',
                body: JSON.stringify({ answers }),
              });
              const r = sub.data;
              slot.innerHTML = `<div class="auth-notice show ${r.passed ? 'success' : 'error'}">Score: ${r.score}/${r.maxScore} (${r.percentage}%) — ${r.passed ? 'PASSED' : 'NOT PASSED'}</div>`;
            } catch (err) {
              toast(err.message, 'error');
            }
          });
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  } catch (err) {
    el.innerHTML = `<p class="auth-notice show error">${esc(err.message)}</p>`;
  }
}

async function loadCourseReviews(courseId, isEnrolled) {
  const el = document.getElementById('courseTabAsync');
  try {
    const res = await apiFetch(`/courses/${courseId}/reviews`);
    const formHtml = isEnrolled
      ? `
      <form class="panel-box stack-form" id="reviewForm">
        <div class="inline-row">
          <label style="width:140px">Rating
            <select name="rating" required>
              <option value="5">5 ★</option>
              <option value="4">4 ★</option>
              <option value="3">3 ★</option>
              <option value="2">2 ★</option>
              <option value="1">1 ★</option>
            </select>
          </label>
          <label style="flex:1;min-width:200px">Comment<input type="text" name="comment" placeholder="Share your experience..." /></label>
          <button class="btn btn-primary btn-sm" type="submit" style="align-self:end">Post Review</button>
        </div>
      </form>`
      : '';
    const reviewsHtml = (res.data || []).length
      ? res.data
          .map(
            (r) => `
          <div class="list-card">
            <div class="list-card-row">
              <strong>${esc(r.user?.name || 'Student')}</strong>
              <span class="badge badge-warn">${'★'.repeat(r.rating)}</span>
            </div>
            <p class="muted" style="margin:6px 0 0">${esc(r.comment || '')}</p>
          </div>`,
          )
          .join('')
      : '<p class="muted">No reviews yet. Be the first enrolled student to review!</p>';

    el.innerHTML = `${formHtml}${reviewsHtml}`;
    document.getElementById('reviewForm')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        await apiFetch(`/courses/${courseId}/reviews`, {
          method: 'POST',
          body: JSON.stringify({
            rating: Number(ev.currentTarget.rating.value),
            comment: ev.currentTarget.comment.value.trim() || undefined,
          }),
        });
        toast('Review posted!', 'success');
        await loadCourseReviews(courseId, isEnrolled);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  } catch (err) {
    el.innerHTML = `<p class="auth-notice show error">${esc(err.message)}</p>`;
  }
}

// ============================================================
// Role-Aware Dashboard Modal
// ============================================================

async function openDashboard(initialTab) {
  if (!state.user) return openAuth('login');
  const tabs = [
    { id: 'learning', label: 'My Learning' },
    { id: 'orders', label: 'Orders & Payments' },
    { id: 'wishlist', label: 'Wishlist' },
    { id: 'notifications', label: `Notifications${state.unreadCount ? ` (${state.unreadCount})` : ''}` },
  ];
  if (hasRole('INSTRUCTOR') || hasRole('ADMIN')) {
    tabs.push({ id: 'instructor', label: 'Instructor Studio' });
  }
  if (hasRole('ADMIN')) {
    tabs.push({ id: 'admin', label: 'Admin Panel' });
  }

  state.currentDashTab = initialTab && tabs.some((t) => t.id === initialTab) ? initialTab : 'learning';
  document.getElementById('dashUserMeta').innerHTML = `<strong>${esc(state.user.name)}</strong><br>${esc(state.user.email)}`;
  document.getElementById('dashTabs').innerHTML = tabs
    .map(
      (t) =>
        `<button class="dash-tab ${t.id === state.currentDashTab ? 'active' : ''}" type="button" data-dash-tab="${esc(t.id)}">${esc(t.label)}</button>`,
    )
    .join('');

  document.querySelectorAll('[data-dash-tab]').forEach((btn) => {
    btn.addEventListener('click', () => openDashboard(btn.dataset.dashTab));
  });

  openModal('dashboardBackdrop');
  await renderDashTab();
}

async function renderDashTab() {
  const el = document.getElementById('dashContent');
  el.innerHTML = '<p class="muted">Loading...</p>';

  try {
    if (state.currentDashTab === 'learning') {
      const res = await apiFetch('/enrollments/me?limit=50');
      const items = res.data || [];
      if (!items.length) {
        el.innerHTML = '<p class="muted">You are not enrolled in any courses yet. Explore the catalog to begin!</p>';
        return;
      }
      const enriched = await Promise.all(
        items.map(async (e) => {
          try {
            const p = await apiFetch(`/courses/${e.course.id}/progress`);
            return { ...e, progress: p.data };
          } catch {
            return { ...e, progress: { completionPercent: 0, completedRequiredLessons: 0, totalRequiredLessons: 0 } };
          }
        }),
      );
      el.innerHTML = enriched
        .map(
          (e) => `
        <div class="list-card">
          <div class="list-card-row">
            <div>
              <strong>${esc(e.course.title)}</strong>
              <div class="muted">Status: ${esc(e.status)} · ${e.progress.completedRequiredLessons}/${e.progress.totalRequiredLessons} required lessons completed (${e.progress.completionPercent}%)</div>
            </div>
            <button class="btn btn-primary btn-sm" type="button" data-open-course="${esc(e.course.slug)}">Open Course</button>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${e.progress.completionPercent}%"></div></div>
        </div>`,
        )
        .join('');
      el.querySelectorAll('[data-open-course]').forEach((b) =>
        b.addEventListener('click', () => {
          closeModal('dashboardBackdrop');
          openCourseModal(b.dataset.openCourse);
        }),
      );
    }

    if (state.currentDashTab === 'orders') {
      const res = await apiFetch('/orders/me?limit=50');
      const orders = res.data || [];
      if (!orders.length) {
        el.innerHTML = '<p class="muted">No orders yet.</p>';
        return;
      }
      el.innerHTML = orders
        .map((o) => {
          const badgeClass = o.status === 'PAID' ? 'badge-ok' : o.status === 'PENDING' ? 'badge-warn' : 'badge-muted';
          const lastPay = o.payments?.[0];
          const titles = o.items.map((i) => i.course.title).join(', ');
          return `
          <div class="list-card">
            <div class="list-card-row">
              <div>
                <strong>${esc(titles)}</strong>
                <div class="muted">Total: ৳${esc(o.totalBdt)} · Created: ${esc(formatDate(o.createdAt))}${o.coupon ? ` · Coupon: ${esc(o.coupon.code)}` : ''}</div>
                ${lastPay ? `<div class="muted">Latest payment: ${esc(lastPay.method)} / ${esc(lastPay.transactionId)} — <strong>${esc(lastPay.status)}</strong>${lastPay.reviewNote ? ` (${esc(lastPay.reviewNote)})` : ''}</div>` : ''}
              </div>
              <span class="badge ${badgeClass}">${esc(o.status)}</span>
            </div>
            ${
              o.status === 'PENDING' && (!lastPay || lastPay.status === 'REJECTED')
                ? `<div style="margin-top:10px" id="payOrderSlot-${esc(o.id)}"><button class="btn btn-light btn-sm" type="button" data-pay-order="${esc(o.id)}">Submit Payment Proof</button></div>`
                : ''
            }
          </div>`;
        })
        .join('');
      el.querySelectorAll('[data-pay-order]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const order = orders.find((o) => o.id === btn.dataset.payOrder);
          renderManualPaymentForm(document.getElementById(`payOrderSlot-${order.id}`), order);
        });
      });
    }

    if (state.currentDashTab === 'wishlist') {
      const res = await apiFetch('/wishlist');
      const items = res.data || [];
      if (!items.length) {
        el.innerHTML = '<p class="muted">Your wishlist is empty.</p>';
        return;
      }
      el.innerHTML = items
        .map(
          (w) => `
        <div class="list-card">
          <div class="list-card-row">
            <div>
              <strong>${esc(w.course.title)}</strong>
              <div class="muted">${w.course.isFree ? 'Free' : `৳${esc(w.course.priceBdt)}`}</div>
            </div>
            <div class="inline-row">
              <button class="btn btn-primary btn-sm" type="button" data-open-course="${esc(w.course.slug)}">View</button>
              <button class="btn btn-outline btn-sm" type="button" data-rm-wish="${esc(w.courseId)}">Remove</button>
            </div>
          </div>
        </div>`,
        )
        .join('');
      el.querySelectorAll('[data-open-course]').forEach((b) =>
        b.addEventListener('click', () => {
          closeModal('dashboardBackdrop');
          openCourseModal(b.dataset.openCourse);
        }),
      );
      el.querySelectorAll('[data-rm-wish]').forEach((b) =>
        b.addEventListener('click', async () => {
          await apiFetch(`/wishlist/${b.dataset.rmWish}`, { method: 'DELETE' });
          toast('Removed from wishlist.');
          renderDashTab();
        }),
      );
    }

    if (state.currentDashTab === 'notifications') {
      const res = await apiFetch('/notifications?limit=30');
      state.unreadCount = res.unreadCount ?? 0;
      renderNavAuth();
      const items = res.data || [];
      el.innerHTML = `
        <div class="inline-row" style="justify-content:space-between;margin-bottom:12px">
          <span class="muted">${state.unreadCount} unread notification(s)</span>
          <button class="btn btn-outline btn-sm" type="button" id="markAllReadBtn">Mark all read</button>
        </div>
        ${
          items.length
            ? items
                .map(
                  (n) => `
              <div class="list-card" style="${n.isRead ? 'opacity:.7' : 'border-color:#c9c4ff'}">
                <div class="list-card-row">
                  <div>
                    <strong>${esc(n.title)}</strong>
                    <div class="muted">${esc(n.message)}</div>
                    <small class="muted">${esc(formatDate(n.createdAt))}</small>
                  </div>
                  ${!n.isRead ? `<button class="btn btn-light btn-sm" type="button" data-read-notif="${esc(n.id)}">Mark read</button>` : '<span class="badge badge-muted">Read</span>'}
                </div>
              </div>`,
                )
                .join('')
            : '<p class="muted">No notifications yet.</p>'
        }`;
      document.getElementById('markAllReadBtn')?.addEventListener('click', async () => {
        await apiFetch('/notifications/read-all', { method: 'POST' });
        await fetchUnreadCount();
        renderDashTab();
      });
      el.querySelectorAll('[data-read-notif]').forEach((b) =>
        b.addEventListener('click', async () => {
          await apiFetch(`/notifications/${b.dataset.readNotif}/read`, { method: 'PATCH' });
          await fetchUnreadCount();
          renderDashTab();
        }),
      );
    }

    if (state.currentDashTab === 'instructor') {
      const res = await apiFetch('/courses/mine?limit=50');
      const courses = res.data || [];
      el.innerHTML = `
        <div class="panel-box">
          <h4 style="margin:0 0 10px">Create New Course (Draft)</h4>
          <form class="stack-form" id="createCourseForm">
            <div class="two-col">
              <label>Course Title<input type="text" name="title" placeholder="e.g. Algorithms (DIU CSE)" required /></label>
              <label>Type
                <select name="type">
                  <option value="ACADEMIC">ACADEMIC</option>
                  <option value="SKILL">SKILL</option>
                </select>
              </label>
            </div>
            <div class="two-col">
              <label>Price (BDT, 0 for Free)<input type="number" name="priceBdt" value="0" min="0" step="0.01" /></label>
              <label>Description<input type="text" name="description" placeholder="Short summary" /></label>
            </div>
            <button class="btn btn-primary btn-sm" type="submit">Create Course</button>
          </form>
        </div>
        ${courses
          .map(
            (c) => `
          <div class="list-card">
            <div class="list-card-row">
              <div>
                <strong>${esc(c.title)}</strong>
                <div class="muted">${esc(c.type)} · ${c.isFree ? 'Free' : `৳${esc(c.priceBdt)}`} · ${c.stats?.enrollmentCount ?? 0} students</div>
              </div>
              <div class="inline-row">
                <span class="badge ${c.status === 'PUBLISHED' ? 'badge-ok' : 'badge-warn'}">${esc(c.status)}</span>
                <button class="btn btn-outline btn-sm" type="button" data-toggle-pub="${esc(c.id)}" data-cur-status="${esc(c.status)}">${c.status === 'PUBLISHED' ? 'Unpublish' : 'Publish'}</button>
              </div>
            </div>
          </div>`,
          )
          .join('')}`;

      document.getElementById('createCourseForm')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const f = ev.currentTarget;
        try {
          await apiFetch('/courses', {
            method: 'POST',
            body: JSON.stringify({
              title: f.title.value.trim(),
              type: f.type.value,
              priceBdt: Number(f.priceBdt.value || 0),
              description: f.description.value.trim() || undefined,
            }),
          });
          toast('Course created in DRAFT status!', 'success');
          renderDashTab();
        } catch (err) {
          toast(err.message, 'error');
        }
      });

      el.querySelectorAll('[data-toggle-pub]').forEach((b) =>
        b.addEventListener('click', async () => {
          const action = b.dataset.curStatus === 'PUBLISHED' ? 'unpublish' : 'publish';
          try {
            await apiFetch(`/courses/${b.dataset.togglePub}/${action}`, { method: 'POST' });
            toast(`Course ${action}ed!`, 'success');
            await loadCourses();
            renderDashTab();
          } catch (err) {
            toast(err.message, 'error');
          }
        }),
      );
    }

    if (state.currentDashTab === 'admin') {
      const [dashRes, payRes] = await Promise.all([
        apiFetch('/admin/dashboard'),
        apiFetch('/admin/payments?status=PENDING&limit=50'),
      ]);
      const d = dashRes.data;
      const pending = payRes.data || [];

      el.innerHTML = `
        <div class="kpi-grid">
          <div class="kpi-card"><small>Students</small><strong>${esc(d.totalStudents)}</strong></div>
          <div class="kpi-card"><small>Published Courses</small><strong>${esc(d.publishedCourses)} / ${esc(d.totalCourses)}</strong></div>
          <div class="kpi-card"><small>Pending Payments</small><strong>${esc(d.pendingPayments)}</strong></div>
          <div class="kpi-card"><small>Verified Revenue</small><strong>৳${esc(d.verifiedRevenueBdt)}</strong></div>
        </div>
        <h4 style="margin:0 0 10px">Pending Manual Payments</h4>
        ${
          pending.length
            ? pending
                .map(
                  (p) => `
              <div class="list-card">
                <div class="list-card-row">
                  <div>
                    <strong>${esc(p.method)} · ${esc(p.transactionId)} · ৳${esc(p.amountBdt)}</strong>
                    <div class="muted">Student: ${esc(p.submittedBy?.name)} (${esc(p.submittedBy?.email)})</div>
                    <div class="muted">Course(s): ${esc(p.order?.items?.map((i) => i.course.title).join(', '))}</div>
                  </div>
                  <div class="inline-row">
                    <button class="btn btn-success btn-sm" type="button" data-approve-pay="${esc(p.id)}">Approve</button>
                    <button class="btn btn-danger btn-sm" type="button" data-reject-pay="${esc(p.id)}">Reject</button>
                  </div>
                </div>
              </div>`,
                )
                .join('')
            : '<p class="muted">No pending payments right now.</p>'
        }`;

      el.querySelectorAll('[data-approve-pay]').forEach((b) =>
        b.addEventListener('click', async () => {
          try {
            await apiFetch(`/payments/${b.dataset.approvePay}/approve`, { method: 'POST', body: JSON.stringify({}) });
            toast('Payment approved and student enrolled!', 'success');
            renderDashTab();
          } catch (err) {
            toast(err.message, 'error');
          }
        }),
      );
      el.querySelectorAll('[data-reject-pay]').forEach((b) =>
        b.addEventListener('click', async () => {
          try {
            await apiFetch(`/payments/${b.dataset.rejectPay}/reject`, {
              method: 'POST',
              body: JSON.stringify({ note: 'Rejected by admin review' }),
            });
            toast('Payment rejected.');
            renderDashTab();
          } catch (err) {
            toast(err.message, 'error');
          }
        }),
      );
    }
  } catch (err) {
    el.innerHTML = `<p class="auth-notice show error">${esc(err.message)}</p>`;
  }
}

// ============================================================
// Event Wiring & Bootstrap
// ============================================================

document.getElementById('year').textContent = String(new Date().getFullYear());

const menuBtn = document.getElementById('menuBtn');
const navlinks = document.getElementById('navlinks');
menuBtn.addEventListener('click', () => navlinks.classList.toggle('open'));
navlinks.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => navlinks.classList.remove('open')));

document.querySelectorAll('.filter').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.filter = btn.dataset.filter;
    document.querySelectorAll('.filter').forEach((b) => b.classList.toggle('active', b === btn));
    loadCourses();
  });
});

document.querySelectorAll('[data-filter-link]').forEach((link) => {
  link.addEventListener('click', () => {
    state.filter = link.dataset.filterLink;
    document.querySelectorAll('.filter').forEach((b) => b.classList.toggle('active', b.dataset.filter === state.filter));
    loadCourses();
  });
});

let searchTimer;
document.getElementById('courseSearch').addEventListener('input', (ev) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.search = ev.target.value;
    loadCourses();
  }, 250);
});

document.querySelectorAll('[data-open-auth]').forEach((btn) => {
  btn.addEventListener('click', () => openAuth(btn.dataset.openAuth));
});
document.querySelectorAll('[data-auth-tab]').forEach((tab) => {
  tab.addEventListener('click', () => setAuthMode(tab.dataset.authTab));
});
document.querySelectorAll('[data-close-modal]').forEach((btn) => {
  btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
});
document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closeModal(backdrop.id);
  });
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    document.querySelectorAll('.modal-backdrop.show').forEach((m) => closeModal(m.id));
  }
});

document.getElementById('openDashboardBtn').addEventListener('click', () => openDashboard('learning'));
document.getElementById('notifBellBtn').addEventListener('click', () => openDashboard('notifications'));

document.getElementById('logoutBtn').addEventListener('click', async () => {
  try {
    await apiFetch('/auth/logout', { method: 'POST' });
  } catch {
    // Ignore logout network error.
  }
  state.accessToken = null;
  state.user = null;
  state.unreadCount = 0;
  renderNavAuth();
  toast('Logged out successfully.');
});

document.getElementById('loginForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = ev.currentTarget;
  const btn = f.querySelector('button[type="submit"]');
  btn.disabled = true;
  clearAuthNotice();
  try {
    const res = await apiFetch('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: f.email.value.trim(), password: f.password.value }),
    });
    state.accessToken = res.data.accessToken;
    state.user = res.data.user;
    renderNavAuth();
    await fetchUnreadCount();
    closeModal('authBackdrop');
    toast(`Welcome back, ${state.user.name}!`, 'success');
    f.reset();
  } catch (err) {
    setAuthNotice(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('registerForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = ev.currentTarget;
  if (f.password.value !== f.confirmPassword.value) {
    setAuthNotice('Your passwords do not match. Please check and try again.', 'error');
    return;
  }
  const btn = f.querySelector('button[type="submit"]');
  btn.disabled = true;
  clearAuthNotice();
  try {
    const body = {
      name: f.name.value.trim(),
      email: f.email.value.trim(),
      password: f.password.value,
      ...(f.phone.value.trim() ? { phone: f.phone.value.trim() } : {}),
    };
    const res = await apiFetch('/auth/register', { method: 'POST', body: JSON.stringify(body) });
    state.accessToken = res.data.accessToken;
    state.user = res.data.user;
    renderNavAuth();
    closeModal('authBackdrop');
    toast(`Account created! Welcome, ${state.user.name}.`, 'success');
    f.reset();
  } catch (err) {
    setAuthNotice(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
});

// Boot: restore session silently via HttpOnly refresh cookie, then load live courses.
(async () => {
  await refreshSession();
  renderNavAuth();
  await Promise.all([loadCourses(), fetchUnreadCount()]);
})();
