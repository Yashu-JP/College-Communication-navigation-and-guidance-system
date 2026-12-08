(function initCampusNotifications() {
  const isAdminPage = window.location.pathname.includes('/admin-');
  const endpoint = isAdminPage ? '/api/admin/notifications' : '/api/student/notifications';

  let drawerEl = null;
  let listEl = null;
  let badgeEl = null;
  let bellBtn = null;

  function ensureBellAndDrawer() {
    bellBtn =
      document.getElementById('notif-bell-btn') ||
      document.querySelector('button[aria-label="Open campus notifications"]');

    if (!bellBtn && isAdminPage) {
      const header = document.querySelector('header');
      if (!header) return false;

      let rightGroup = header.querySelector('.flex.items-center.gap-gutter-xs, .flex.items-center.gap-gutter-sm:last-child');
      if (!rightGroup || rightGroup === header.firstElementChild) {
        rightGroup = document.createElement('div');
        rightGroup.className = 'relative flex items-center gap-gutter-xs shrink-0';
        const lastEl = header.lastElementChild;
        if (lastEl && lastEl !== header.firstElementChild) {
          header.insertBefore(rightGroup, lastEl);
          rightGroup.appendChild(lastEl);
        } else {
          header.appendChild(rightGroup);
        }
      }

      bellBtn = document.createElement('button');
      bellBtn.id = 'admin-notif-bell-btn';
      bellBtn.type = 'button';
      bellBtn.setAttribute('aria-label', 'Open campus notifications');
      bellBtn.className =
        'relative inline-flex items-center justify-center w-9 h-9 rounded-full bg-surface-container text-on-surface border border-outline-variant hover:bg-tertiary-container';
      bellBtn.innerHTML =
        '<span class="material-symbols-outlined text-title-md" aria-hidden="true">notifications</span>';
      rightGroup.insertBefore(bellBtn, rightGroup.firstChild);
    }

    if (!bellBtn) return false;

    const parent = bellBtn.parentElement;
    if (parent) parent.classList.add('relative');
    bellBtn.classList.add('relative');
    bellBtn.removeAttribute('onclick');

    badgeEl = bellBtn.querySelector('.notif-badge-dot');
    if (!badgeEl) {
      badgeEl = document.createElement('span');
      badgeEl.className =
        'notif-badge-dot hidden absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-primary text-on-primary font-mono text-[10px] leading-[18px] text-center font-bold';
      bellBtn.appendChild(badgeEl);
    }

    drawerEl = document.getElementById('notif-drawer');
    if (!drawerEl && parent) {
      drawerEl = document.createElement('div');
      drawerEl.id = 'notif-drawer';
      drawerEl.className =
        'hidden absolute right-0 top-12 w-72 max-w-[90vw] rounded-md bg-surface-container border border-outline-variant p-gutter-md shadow-md z-30 flex flex-col gap-gutter-sm';
      drawerEl.innerHTML =
        '<div class="flex items-center justify-between pb-gutter-xs border-b border-outline-variant">' +
          '<span class="font-title text-title-md text-on-surface">' + (isAdminPage ? 'Admin notifications' : 'Notifications') + '</span>' +
          '<button type="button" class="notif-close-btn font-label text-label-sm text-primary hover:underline">Close</button>' +
        '</div>' +
        '<div id="notif-list" class="flex flex-col gap-gutter-xs max-h-72 overflow-y-auto">' +
          '<p class="font-body text-body-md text-on-surface-variant">No notifications yet.</p>' +
        '</div>';
      parent.appendChild(drawerEl);
      drawerEl.querySelector('.notif-close-btn').addEventListener('click', () => {
        drawerEl.classList.add('hidden');
      });
    }

    listEl = document.getElementById('notif-list');
    bellBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleCampusNotifications();
    });

    document.addEventListener('click', (e) => {
      if (drawerEl && !drawerEl.classList.contains('hidden') && !drawerEl.contains(e.target) && !bellBtn.contains(e.target)) {
        drawerEl.classList.add('hidden');
      }
    });

    return true;
  }

  function renderItems(items) {
    if (badgeEl) {
      if (items.length > 0) {
        badgeEl.textContent = items.length > 9 ? '9+' : String(items.length);
        badgeEl.classList.remove('hidden');
      } else {
        badgeEl.classList.add('hidden');
      }
    }
    if (!listEl) return;

    if (!items.length) {
      listEl.innerHTML =
        '<p class="font-body text-body-md text-on-surface-variant">No notifications yet.</p>';
      return;
    }

    listEl.innerHTML = '';
    items.forEach((n) => {
      const card = document.createElement(n.href ? 'a' : 'div');
      if (n.href) card.href = n.href;
      card.className =
        'block rounded-DEFAULT bg-surface-container-low p-gutter-sm hover:bg-tertiary-container transition-colors';
      card.innerHTML =
        '<p class="font-title text-label-lg text-on-surface"></p>' +
        '<p class="font-body text-body-md text-on-surface-variant"></p>';
      card.querySelector('p.font-title').textContent = n.title || 'Notification';
      card.querySelector('p.font-body').textContent = n.body || '';
      listEl.appendChild(card);
    });
  }

  async function fetchNotifications() {
    try {
      const res = await fetch(endpoint);
      if (!res.ok) return;
      const data = await res.json();
      renderItems(Array.isArray(data.items) ? data.items : []);
    } catch (err) {}
  }

  async function toggleCampusNotifications() {
    if (!drawerEl && !ensureBellAndDrawer()) return;
    const isHidden = drawerEl.classList.toggle('hidden');
    if (!isHidden) {
      await fetchNotifications();
    }
  }

  window.toggleNotifications = toggleCampusNotifications;
  window.refreshCampusNotifications = fetchNotifications;

  document.addEventListener('DOMContentLoaded', () => {
    if (ensureBellAndDrawer()) {
      fetchNotifications();
    }
  });
})();
