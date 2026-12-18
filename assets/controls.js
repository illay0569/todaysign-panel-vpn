(() => {
  let sequence = 0, active = null;
  const selects = new WeakMap();
  const make = (tag, className, text) => {
    const element = document.createElement(tag);
    element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const paths = {
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    chevron: 'm6 9 6 6 6-6',
    check: 'm5 12 4 4L19 6',
    toggle: 'M12 3v9M7 5a8 8 0 1 0 10 0',
    renew: 'M8 3v4M16 3v4M4 10h16M12 13v5M9.5 15.5h5M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2',
    reset: 'M3 10a9 9 0 1 1 2 8M3 4v6h6',
    disconnect: 'm4 4 16 16M8 8l-3 3a4 4 0 0 0 6 6l2-2M11 5l2-2a4 4 0 0 1 6 6l-2 2',
    'rotate-link': 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
    'rotate-credentials': 'M15 11a4 4 0 1 0-3-7 4 4 0 0 0 3 7ZM12 10 3 19v2h3v-3h3v-3h3',
    archive: 'M3 4h18v5H3zM5 9v11h14V9M10 13h4',
    restore: 'M3 4h18v5H3zM5 9v11h14V9m-10 6 3-3 3 3m-3-3v6',
    delete: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7'
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', paths[name] || paths.more);
    svg.append(path);
    return svg;
  }
  function create({ label, ariaLabel, options, onSelect, menu = false, className = '' }) {
    const root = make('div', 'am-dropdown ' + className);
    const trigger = make('button', 'am-select-trigger');
    trigger.type = 'button';
    trigger.id = 'am-control-' + ++sequence;
    trigger.setAttribute('aria-haspopup', menu ? 'menu' : 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    if (ariaLabel) trigger.setAttribute('aria-label', ariaLabel);
    const caption = make('span', 'am-select-caption', label);
    if (menu) trigger.append(icon('more'));
    trigger.append(caption, icon('chevron'));
    const popup = make('div', 'am-select-popup');
    const optionsPane = make('div', 'am-select-options');
    optionsPane.setAttribute('role', 'presentation');
    popup.append(optionsPane);
    popup.id = trigger.id + '-popup';
    popup.hidden = true;
    popup.setAttribute('role', menu ? 'menu' : 'listbox');
    popup.setAttribute('aria-labelledby', trigger.id);
    trigger.setAttribute('aria-controls', popup.id);
    const popover = typeof popup.showPopover === 'function';
    if (popover) popup.setAttribute('popover', 'manual');
    root.append(trigger, popup);
    let items = [], current = 0, search = '', searchedAt = 0;
    function position() {
      if (active !== control) return;
      const rect = trigger.getBoundingClientRect(), vv = window.visualViewport;
      const leftEdge = (vv?.offsetLeft || 0) + 12, topEdge = (vv?.offsetTop || 0) + 12;
      const rightEdge = leftEdge + (vv?.width || innerWidth) - 24;
      const bottomEdge = topEdge + (vv?.height || innerHeight) - 24;
      if (!trigger.isConnected || rect.bottom < topEdge || rect.top > bottomEdge) return close();
      const width = Math.min(menu ? 256 : Math.max(rect.width, 240), rightEdge - leftEdge);
      popup.style.width = width + 'px';
      const below = Math.max(0, bottomEdge - rect.bottom - 8);
      const above = Math.max(0, rect.top - topEdge - 8);
      const desired = Math.min(optionsPane.scrollHeight + 16, 420);
      const up = below < desired && above > below;
      const available = up ? above : below;
      popup.style.maxHeight = Math.min(420, available) + 'px';
      const height = popup.getBoundingClientRect().height;
      const x = Math.max(leftEdge, Math.min(rect.right - width, rightEdge - width));
      const y = Math.max(topEdge, up ? rect.top - height - 8 : rect.bottom + 8);
      popup.style.left = x + 'px';
      popup.style.top = y + 'px';
      const placed = popup.getBoundingClientRect();
      popup.style.left = x - (placed.left - x) + 'px';
      popup.style.top = y - (placed.top - y) + 'px';
      popup.dataset.side = up ? 'above' : 'below';
    }
    function focus(index) {
      current = (index + items.length) % items.length;
      items[current]?.focus({ preventScroll: true });
      items[current]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    function close(restore = false) {
      if (active !== control) return;
      active = null;
      if (popover && popup.matches(':popover-open')) popup.hidePopover();
      popup.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (!popover) root.append(popup);
      if (restore && trigger.isConnected) trigger.focus({ preventScroll: true });
    }
    function open(last = false) {
      if (trigger.disabled) return;
      active?.close();
      items = []; search = '';
      optionsPane.replaceChildren();
      options().forEach(option => {
        const item = make(menu ? 'button' : 'div', 'am-select-option');
        if (menu) item.type = 'button';
        item.tabIndex = -1;
        item.setAttribute('role', menu ? 'menuitem' : 'option');
        if (!menu) item.setAttribute('aria-selected', String(!!option.selected));
        if (option.danger) item.classList.add('am-option-danger');
        if (option.disabled) item.setAttribute('aria-disabled', 'true');
        if (menu) item.append(icon(option.value));
        item.append(make('span', 'am-option-caption', option.label));
        if (!menu) item.append(icon('check'));
        if (!option.disabled) {
          items.push(item);
          item.addEventListener('focus', () => { current = items.indexOf(item); });
          item.addEventListener('click', () => { close(true); onSelect(option.value); });
        }
        optionsPane.append(item);
      });
      if (!items.length) return;
      active = control;
      popup.hidden = false;
      if (popover) popup.showPopover();
      else (root.closest('dialog') || document.body).append(popup);
      trigger.setAttribute('aria-expanded', 'true');
      position();
      const selected = items.findIndex(item => item.getAttribute('aria-selected') === 'true');
      focus(last ? items.length - 1 : Math.max(0, selected));
    }
    trigger.addEventListener('click', () => active === control ? close() : open());
    trigger.addEventListener('keydown', event => {
      if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault(); open(event.key === 'ArrowUp');
      }
    });
    popup.addEventListener('keydown', event => {
      const key = event.key;
      if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' '].includes(key)) {
        event.preventDefault();
        if (key === 'Enter' || key === ' ') items[current]?.click();
        else focus(key === 'Home' ? 0 : key === 'End' ? items.length - 1 : current + (key === 'ArrowDown' ? 1 : -1));
      } else if (key === 'Tab') close(true);
      else if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        search = (Date.now() - searchedAt > 700 ? '' : search) + key.toLocaleLowerCase();
        searchedAt = Date.now();
        const found = items.findIndex(item => item.textContent.trim().toLocaleLowerCase().startsWith(search));
        if (found >= 0) focus(found);
      }
    });
    const control = { root, trigger, popup, caption, open, close, position };
    return control;
  }
  function enhance(select) {
    if (selects.has(select) || select.multiple) return;
    const label = select.getAttribute('aria-label') || [...(select.labels || [])].map(l => [...l.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim()).join(' ');
    const control = create({
      ariaLabel: label,
      options: () => [...select.options].map(o => ({ value: o.value, label: o.textContent, selected: o.selected, disabled: o.disabled })),
      onSelect(value) {
        const changed = select.value !== value;
        select.value = value; sync(select);
        if (changed) {
          select.dispatchEvent(new Event('input', { bubbles: true }));
          select.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
    });
    control.trigger.id = select.id + 'Control';
    control.popup.setAttribute('aria-labelledby', control.trigger.id);
    const labels = [...(select.labels || [])];
    select.after(control.root);
    select.hidden = true;
    select.dataset.themed = 'true';
    labels.filter(l => l.htmlFor === select.id).forEach(l => { l.htmlFor = control.trigger.id; });
    selects.set(select, control);
    control.ariaLabel = label;
    select.addEventListener('change', () => sync(select));
    select.form?.addEventListener('reset', () => setTimeout(() => sync(select), 0));
    sync(select);
  }
  function sync(select) {
    const control = selects.get(select);
    if (!control) return;
    control.caption.textContent = select.selectedOptions[0]?.textContent || '';
    control.trigger.setAttribute('aria-label', [control.ariaLabel, control.caption.textContent].filter(Boolean).join(', '));
    control.trigger.disabled = select.disabled;
  }
  document.addEventListener('pointerdown', event => {
    if (active && !active.root.contains(event.target) && !active.popup.contains(event.target)) active.close();
  });
  document.addEventListener('focusin', event => {
    if (active && !active.root.contains(event.target) && !active.popup.contains(event.target)) active.close();
  });
  document.addEventListener('keydown', event => {
    if (active && event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); active.close(true);
    }
  }, true);
  document.addEventListener('scroll', event => {
    if (active && !active.popup.contains(event.target)) active.position();
  }, true);
  window.addEventListener('resize', () => active?.position());
  window.visualViewport?.addEventListener('resize', () => active?.position());
  window.visualViewport?.addEventListener('scroll', () => active?.position());
  window.addEventListener('hashchange', () => active?.close());
  document.addEventListener('close', event => {
    if (active && event.target.contains(active.root)) active.close();
  }, true);
  window.TodaysignControls = {
    menu: config => create({ ...config, menu: true }).root,
    sync,
    enhance,
    isOpen: () => !!active,
    close: () => active?.close()
  };
  document.querySelectorAll('select[data-panel-select]').forEach(enhance);
})();

/* ===== Themes + Persian language (v2.1.0) =====
   Themes: light (default, design 2), dark, ocean, forest, auto.
   Language: English (default) / Persian (fa, RTL, Vazirmatn, Jalali dates).
   Persisted in localStorage; applied on panel, login and subscription page. */
(() => {
  const THEMES = ['light','dark','ocean','forest','auto'];
  const FA = {
    'Overview':'نمای کلی','Subscriptions':'اشتراک‌ها','Configs':'کانفیگ‌ها','Customize':'شخصی‌سازی','Users':'کاربران','Traffic usage':'مصرف ترافیک','Management space':'فضای مدیریت','Quick access':'دسترسی سریع','Smart connection control':'مدیریت هوشمند اتصال','Main menu':'منوی اصلی','Mobile navigation':'ناوبری موبایل','Open menu':'باز کردن منو','Close menu':'بستن منو','Panel admin':'مدیر پنل','Connecting':'در حال اتصال','Check for updates':'بررسی به‌روزرسانی','Panel overview':'نمای کلی پنل','YOUR NETWORK, AT A GLANCE':'شبکه شما، در یک نگاه','YOUR CONNECTION, SIMPLIFIED':'اتصال شما، ساده و راحت','Connection status, services and traffic usage; all at a glance.':'وضعیت اتصال، سرویس‌ها و مصرف ترافیک؛ همه در یک نگاه.','Update':'به‌روزرسانی','Update stats':'به‌روزرسانی آمار','Update data':'به‌روزرسانی داده','Connection start':'شروع اتصال','Copy the subscription link and in the app VPN enter it yourself.':'لینک اشتراک را کپی کنید و در برنامه VPN وارد کنید.','Get subscription':'دریافت اشتراک','View configs':'مشاهده کانفیگ‌ها','One link, all connections':'یک لینک، همه اتصال‌ها','One link for all your connections.':'یک لینک برای همه اتصال‌های شما.','Smart subscription':'اشتراک هوشمند','Panel shared subscription link':'لینک اشتراک مشترک پنل','Copy link':'کپی لینک','Copy':'کپی','Copy subscription link':'کپی لینک اشتراک','Copy all configs':'کپی همه کانفیگ‌ها','Copy shown items':'کپی موارد نمایشی','Copy filtered link':'کپی لینک فیلترشده','Open subscription page ↗':'باز کردن صفحه اشتراک ↗','Subscription link':'لینک اشتراک','Single subscription link':'لینک اشتراک تکی','Automatic app detection':'تشخیص خودکار برنامه','Operator filter':'فیلتر اپراتور','Subscription format':'قالب اشتراک','All operators':'همه اپراتورها','All protocols':'همه پروتکل‌ها','All configs':'همه کانفیگ‌ها','All users':'همه کاربران','All':'همه','Direct filter without changing saved configs':'فیلتر مستقیم بدون تغییر کانفیگ‌های ذخیره‌شده','⚡ Custom subscription link builder (operator and format)':'⚡ سازنده لینک اشتراک سفارشی (اپراتور و قالب)','Search configs':'جستجوی کانفیگ','Search user':'جستجوی کاربر','Search name or note…':'جستجوی نام یا یادداشت…','Active':'فعال','Disabled':'غیرفعال','Expired':'منقضی‌شده','Volume exhausted':'حجم تمام شده','Volume or time ended':'حجم یا زمان تمام شده','Valid accounts':'حساب‌های معتبر','Total users':'کل کاربران','Connected account':'حساب متصل','Account has validity; not necessarily connected':'حساب اعتبار دارد؛ لزوماً متصل نیست','Each account counts once; a shared link is one account, not a number of devices or people.':'هر حساب یک بار شمرده می‌شود؛ لینک مشترک یک حساب است، نه تعداد دستگاه یا نفر.','Live':'زنده','Live speed':'سرعت زنده','Live speed of all configs':'سرعت زنده همه کانفیگ‌ها','Download':'دانلود','Upload':'آپلود','Download today (UTC)':'دانلود امروز (UTC)','Upload today (UTC)':'آپلود امروز (UTC)','This month':'این ماه','This month usage':'مصرف این ماه','Month download':'دانلود ماه','Month upload':'آپلود ماه','Month total':'مجموع ماه','Remaining monthly cap':'سقف ماهانه باقی‌مانده','Recorded usage chart':'نمودار مصرف ثبت‌شده','Chart range':'بازه نمودار','7 days':'۷ روز','Today':'امروز','All time':'همه زمان','Usage in Tehran time; the chart fills as traffic passes.':'مصرف به وقت تهران؛ نمودار با عبور ترافیک پر می‌شود.','Usage details →':'جزئیات مصرف →','Last 60 seconds':'۶۰ ثانیه گذشته','Last update':'آخرین به‌روزرسانی','Waiting for traffic':'در انتظار ترافیک','Waiting for check':'در انتظار بررسی','Waiting for first connection':'در انتظار اولین اتصال','Ready to check':'آماده بررسی','Check again':'بررسی دوباره','Check public connection':'بررسی اتصال عمومی','Detected public address':'آدرس عمومی شناسایی‌شده','source':'منبع','Public address override':'آدرس عمومی دستی (جایگزین)','Only if detection is wrong: enter the address users reach this panel with, e.g. https://your-domain.example or http://203.0.113.10:8080. Leave empty for automatic detection. Environment variables (PUBLIC_URL) take precedence.':'فقط اگر شناسایی خودکار اشتباه است: آدرسی را وارد کنید که کاربران با آن به پنل می‌رسند، مثلاً https://your-domain.example یا http://203.0.113.10:8080. برای شناسایی خودکار خالی بگذارید. متغیرهای محیطی (PUBLIC_URL) اولویت دارند.','Save':'ذخیره','env':'متغیر محیطی','settings':'تنظیمات پنل','header':'هدر پروکسی','learned':'یادگرفته‌شده','default':'پیش‌فرض','Fixed by environment variables (PUBLIC_URL / PUBLIC_HOST) on this host; the field below is ignored until they are removed.':'با متغیرهای محیطی (PUBLIC_URL / PUBLIC_HOST) روی این میزبان ثابت شده است؛ تا وقتی حذف نشوند، فیلد زیر نادیده گرفته می‌شود.','Saved. Configs and the subscription link now use this address; refresh the subscription in the app.':'ذخیره شد. کانفیگ‌ها و لینک اشتراک حالا از این آدرس استفاده می‌کنند؛ اشتراک را در برنامه به‌روزرسانی کنید.','Cleared. Automatic detection is active again; refresh the subscription in the app.':'پاک شد. شناسایی خودکار دوباره فعال است؛ اشتراک را در برنامه به‌روزرسانی کنید.','Check address and connection':'بررسی آدرس و اتصال','Checking…':'در حال بررسی…','Checking public address and connection…':'در حال بررسی آدرس عمومی و اتصال…','Check failed':'بررسی ناموفق بود','Connection check finished.':'بررسی اتصال تمام شد.','Connection check failed.':'بررسی اتصال ناموفق بود.','You are offline; reconnect and try the check again.':'آفلاین هستید؛ دوباره وصل شوید و بررسی را تکرار کنید.','Server details':'جزئیات سرور','Server location':'موقعیت سرور','Connection port':'پورت اتصال','Connection engines':'موتورهای اتصال','Secure tunnel':'تونل امن','Open tunnel':'تونل باز','System resources':'منابع سیستم','CPU capacity':'ظرفیت پردازنده','Panel CPU usage':'مصرف پردازنده پنل','RAM':'حافظه','Runtime memory':'حافظه اجرایی','Runtime uptime':'زمان روشن بودن','Panel uptime':'زمان روشن بودن پنل','Hosting':'میزبانی','Available protocols':'پروتکل‌های موجود','VLESS Encryption':'رمزنگاری VLESS','Encrypt plain (no-TLS) VLESS configs so current Xray apps accept them. TLS configs are unchanged; sing-box apps keep the plain variant.':'کانفیگ‌های VLESS بدون TLS را رمزنگاری می‌کند تا برنامه‌های جدید Xray آن‌ها را بپذیرند. کانفیگ‌های TLS بدون تغییر می‌مانند؛ برنامه‌های sing-box نسخه ساده را نگه می‌دارند.','Active: plain VLESS links carry VLESS Encryption. Refresh the subscription in the app.':'فعال است: لینک‌های VLESS ساده دارای رمزنگاری VLESS هستند. اشتراک را در برنامه به‌روزرسانی کنید.','On, but the Xray encryption engine is not running; plain links are served for now.':'روشن است، اما موتور رمزنگاری Xray اجرا نمی‌شود؛ فعلاً لینک‌های ساده ارائه می‌شوند.','Off: plain VLESS links are served (current Xray apps may refuse them on a public address).':'خاموش است: لینک‌های VLESS ساده ارائه می‌شوند (برنامه‌های جدید Xray ممکن است آن‌ها را روی آدرس عمومی رد کنند).','Fixed by the ENABLE_VLESS_ENCRYPTION environment variable on this host.':'با متغیر محیطی ENABLE_VLESS_ENCRYPTION روی این میزبان ثابت شده است.','Available configs':'کانفیگ‌های موجود','configs available':'کانفیگ موجود','Configs, at your disposal':'کانفیگ‌ها، در اختیار شما','Take them all at once or copy only the connection you want.':'همه را یکجا بگیرید یا فقط اتصال دلخواه را کپی کنید.','Showing a config does not mean the connection works; check the engine status too.':'نمایش کانفیگ به معنی کار کردن اتصال نیست؛ وضعیت موتور را هم بررسی کنید.','Support for each config depends on your chosen app.':'پشتیبانی هر کانفیگ به برنامه انتخابی شما بستگی دارد.','Code QR':'کد QR','Scan code QR':'اسکن کد QR','Show code QR':'نمایش کد QR','Close code QR':'بستن کد QR','Close':'بستن','Cancel':'انصراف','Apply change':'اعمال تغییر','Save user':'ذخیره کاربر','Create new user':'ساخت کاربر جدید','＋ Create user':'＋ ساخت کاربر','Add new users':'افزودن کاربر جدید','User name':'نام کاربر','e.g. Ali Rezaei':'مثلاً علی رضایی','Allowed volume (GiB)':'حجم مجاز (گیگابایت)','Validity duration (days)':'مدت اعتبار (روز)','Validity start':'شروع اعتبار','from creation or duration change':'از زمان ساخت یا تغییر مدت','from first connection':'از اولین اتصال','Automatic volume reset (days)':'بازنشانی خودکار حجم (روز)','User is enabled':'کاربر فعال است','User allowed protocols':'پروتکل‌های مجاز کاربر','Admin private note':'یادداشت خصوصی مدیر','Description or order details':'توضیحات یا جزئیات سفارش','is not shown on the subscription page.':'در صفحه اشتراک نمایش داده نمی‌شود.','Independent users; zero volume and time mean unlimited.':'کاربران مستقل؛ حجم و زمان صفر یعنی نامحدود.','0 = Unlimited; total upload and download of all connections.':'۰ = نامحدود؛ مجموع آپلود و دانلود همه اتصال‌ها.','0 = Unlimited time.':'۰ = زمان نامحدود.','0 = No automatic reset. Validity time is not extended.':'۰ = بدون بازنشانی خودکار. زمان اعتبار تمدید نمی‌شود.','Archive':'بایگانی','Filter user status':'فیلتر وضعیت کاربر','Renewal days (0 = unlimited)':'روزهای تمدید (۰ = نامحدود)','Close user form':'بستن فرم کاربر','Close user actions':'بستن عملیات کاربر','Full panel backup':'پشتیبان کامل پنل','Users backup':'پشتیبان کاربران','Backup file JSON':'فایل پشتیبان JSON','Restore backup':'بازیابی پشتیبان','Restore users backup':'بازیابی پشتیبان کاربران','Validate file':'اعتبارسنجی فایل','Close restore':'بستن بازیابی','Panel update':'به‌روزرسانی پنل','Current version':'نسخه فعلی','Latest version':'آخرین نسخه','Checking version…':'در حال بررسی نسخه…','View update':'مشاهده به‌روزرسانی','Update todaysign':'به‌روزرسانی Today Sign','Remind me later':'بعداً یادآوری کن','Close update':'بستن به‌روزرسانی','Release notes ↗':'یادداشت‌های انتشار ↗','Log out of panel':'خروج از پنل','Telegram channel':'کانال تلگرام','Join Today Sign':'به Today Sign بپیوندید','Stay with Today Sign':'با Today Sign بمانید','With Today Sign, always connected':'با Today Sign، همیشه متصل','News and connection guides on the Telegram channel':'اخبار و راهنمای اتصال در کانال تلگرام','News, guides and updates on the Telegram channel':'اخبار، راهنماها و به‌روزرسانی‌ها در کانال تلگرام','One simple connection, a world without borders.':'یک اتصال ساده، جهانی بدون مرز.','Loading…':'در حال بارگذاری…','Loading data…':'در حال بارگذاری داده…','Loading stats…':'در حال بارگذاری آمار…','Loading status…':'در حال بارگذاری وضعیت…','Loading server status…':'در حال بارگذاری وضعیت سرور…','Loading configs…':'در حال بارگذاری کانفیگ‌ها…','Not set':'تنظیم نشده','Now':'اکنون','Maximum count':'حداکثر تعداد','Connection summary':'خلاصه اتصال','Direct links':'لینک‌های مستقیم','App-compatible link':'لینک سازگار با برنامه','Applications':'برنامه‌ها','Add subscription':'افزودن اشتراک','Download profile':'دانلود پروفایل','Your subscription':'اشتراک شما','Your subscription | Todaysign Panel':'اشتراک شما | پنل Today Sign','Todaysign Panel | Connection management':'پنل Today Sign | مدیریت اتصال','Connect with your preferred app':'با برنامه دلخواهتان متصل شوید','Install the app and enter the subscription link in the add-subscription section.':'برنامه را نصب کنید و لینک اشتراک را در بخش افزودن اشتراک وارد کنید.','If the app was not detected automatically':'اگر برنامه به‌صورت خودکار تشخیص داده نشد','Some apps do not send their name when fetching the subscription. Choose the right format and copy the compatible link.':'بعضی برنامه‌ها هنگام دریافت اشتراک نامشان را نمی‌فرستند. قالب درست را انتخاب و لینک سازگار را کپی کنید.','Subscription sections':'بخش‌های اشتراک','Usage stats · App guides · Copy configs individually':'آمار مصرف · راهنمای برنامه‌ها · کپی تکی کانفیگ‌ها','⚡ Test your internet ping and jitter':'⚡ تست پینگ و جیتر اینترنت شما','⚡ Browser ping and jitter test':'⚡ تست پینگ و جیتر مرورگر','Gaming and low ping':'بازی و پینگ پایین','Copied.':'کپی شد.','Copy failed.':'کپی ناموفق بود.','Data updated.':'داده به‌روز شد.','Changes applied.':'تغییرات اعمال شد.','Failed to load data.':'بارگذاری داده ناموفق بود.','Delete':'حذف','Edit':'ویرایش','Enable':'فعال کردن','Disable':'غیرفعال کردن','Archive user':'بایگانی کاربر','Apply and restart':'اعمال و راه‌اندازی مجدد','Advanced connection settings':'تنظیمات پیشرفته اتصال','Config name':'نام کانفیگ','Connection link':'لینک اتصال','Create custom config':'ساخت کانفیگ سفارشی','New config':'کانفیگ جدید','No config available.':'کانفیگی موجود نیست.','Excellent':'عالی','Good':'خوب','Home':'خانه','Panel':'پنل','Config':'کانفیگ','Dark theme':'تم تیره','Warm theme':'تم گرم','Enable dark theme':'فعال کردن تم تیره','Enable warm theme':'فعال کردن تم گرم','Dark theme enabled.':'تم تیره فعال شد.','Warm theme enabled.':'تم گرم فعال شد.','Sign in':'ورود','Setup':'راه‌اندازی','Welcome back':'خوش برگشتید','Start a fresh connection':'شروع یک اتصال تازه','Panel setup':'راه‌اندازی پنل','Sign in to panel':'ورود به پنل','Password':'رمز عبور','Repeat password':'تکرار رمز عبور','Show password':'نمایش رمز عبور','Your password':'رمز عبور شما','At least 8 characters':'حداقل ۸ نویسه','Enter the password again':'رمز عبور را دوباره وارد کنید','Create password and sign in':'ساخت رمز و ورود','Sign in to Todaysign Panel':'ورود به پنل Today Sign','Setup key':'کلید راه‌اندازی','The password is not correct.':'رمز عبور درست نیست.','Passwords do not match.':'رمزها یکسان نیستند.','Password must be at least 8 characters.':'رمز عبور باید حداقل ۸ نویسه باشد.','Too many failed attempts; try again in 15 minutes.':'تلاش ناموفق زیاد؛ ۱۵ دقیقه دیگر دوباره امتحان کنید.','Theme':'تم','Language':'زبان','Light':'روشن','Dark':'تیره','Ocean':'اقیانوسی','Forest':'جنگلی','Auto':'خودکار','English':'English','Persian':'فارسی',"7-day usage, including today":"مصرف ۷ روز گذشته، با احتساب امروز","Active protocol and transport":"پروتکل و انتقال فعال","Active service":"سرویس فعال","Add by name":"افزودن با نام","Add subscription to":"افزودن اشتراک به","After first connection":"پس از اولین اتصال","Automatic check is disabled in server settings.":"بررسی خودکار در تنظیمات سرور غیرفعال است.","Automatic configs are ready. Create a personal connection here and add it to the same subscription.":"کانفیگ‌های خودکار آماده‌اند. اینجا یک اتصال شخصی بسازید و به همان اشتراک اضافه کنید.","Automatic copy is not available in this browser.":"کپی خودکار در این مرورگر در دسترس نیست.","Backup todaysign, maximum 16 MB.":"پشتیبان Today Sign، حداکثر ۱۶ مگابایت.","Build an advanced config, save it into the subscription, or connect the panel outbound to another server.":"کانفیگ پیشرفته بسازید، در اشتراک ذخیره کنید یا خروجی پنل را به سرور دیگری وصل کنید.","CONFIG STUDIO":"استودیو کانفیگ","Changing a started validity period counts time from the moment of saving. To add days to the remaining validity, use «Renew validity» use it.":"تغییر مدت اعتبار شروع‌شده، زمان را از لحظه ذخیره حساب می‌کند. برای افزودن روز به اعتبار باقی‌مانده از «تمدید اعتبار» استفاده کنید.","Chart of speed samples in the last 60 seconds":"نمودار نمونه‌های سرعت در ۶۰ ثانیه گذشته","Check failed:":"بررسی ناموفق بود:","Checking the new version startup…":"در حال بررسی شروع نسخه جدید…","Choose the backup file.":"فایل پشتیبان را انتخاب کنید.","Choose the config you want, copy it or code QR scan it.":"کانفیگ دلخواه را انتخاب کنید، کپی کنید یا کد QR آن را اسکن کنید.","Clean up smart automatic configs":"پاک‌سازی کانفیگ‌های خودکار هوشمند","Clicking the button downloads the new version. Current connections drop briefly during the restart.":"با کلیک روی دکمه نسخه جدید دانلود می‌شود. اتصال‌های فعلی هنگام راه‌اندازی مجدد لحظه‌ای قطع می‌شوند.","Clipboard fallback":"روش جایگزین کپی","Close current connections":"بستن اتصال‌های فعلی","Close the add-subscription guide":"بستن راهنمای افزودن اشتراک","Code QR Subscription":"کد QR اشتراک","Coming soon":"به‌زودی","Config output":"خروجی کانفیگ","Config removed from the subscription.":"کانفیگ از اشتراک حذف شد.","Config saved and placed in that account subscription.":"کانفیگ ذخیره و در اشتراک آن حساب قرار گرفت.","Config, your style":"کانفیگ، به سبک شما","Connection account":"حساب اتصال","Connection configs":"کانفیگ‌های اتصال","Connection customization":"شخصی‌سازی اتصال","Connection is offline":"اتصال آفلاین است","Connection link or Outbound JSON":"لینک اتصال یا JSON خروجی","Connection type":"نوع اتصال","Copy config":"کپی کانفیگ","Copy file WireGuard":"کپی فایل WireGuard","Copy output":"کپی خروجی","Copy subscription":"کپی اشتراک","Create independent subscriptions, set volume and time, and track each user usage.":"اشتراک‌های مستقل بسازید، حجم و زمان تعیین کنید و مصرف هر کاربر را پیگیری کنید.","Current validity:":"اعتبار فعلی:","Delete all auto-generated smart configs of this account? Your manual configs are kept.":"همه کانفیگ‌های هوشمند خودکار این حساب حذف شوند؟ کانفیگ‌های دستی شما می‌مانند.","Direct link, output Xray or Xray Fragment Copy each config and measure your own network ping and jitter directly.":"لینک مستقیم، خروجی Xray یا Xray Fragment؛ هر کانفیگ را کپی کنید و پینگ و جیتر شبکه خودتان را مستقیم اندازه بگیرید.","Distinct name":"نام متمایز","Download WireGuard Profile":"دانلود پروفایل WireGuard","Download output":"دانلود خروجی","Downloading and verifying the installer…":"در حال دانلود و بررسی نصب‌کننده…","Each enabled item is added to the subscription with that account details, next to the automatic configs. Turning this item off does not disable the account.":"هر مورد فعال با جزئیات آن حساب، کنار کانفیگ‌های خودکار به اشتراک اضافه می‌شود. خاموش کردن این مورد حساب را غیرفعال نمی‌کند.","Existing users are kept. Duplicate accounts or keys are skipped and duplicate names for new accounts are made distinct. Usage, validity and links of new accounts are restored from the file.":"کاربران موجود می‌مانند. حساب‌ها یا کلیدهای تکراری رد می‌شوند و نام‌های تکراری حساب‌های جدید متمایز می‌شوند. مصرف، اعتبار و لینک‌های حساب‌های جدید از فایل بازیابی می‌شوند.","Failed to load data. Check the connection and refresh the page.":"بارگذاری داده ناموفق بود. اتصال را بررسی و صفحه را تازه کنید.","Failed to load gate status:":"بارگذاری وضعیت درگاه ناموفق بود:","Fast and light client iOS with direct support for VLESS, VMess and Trojan on Cloudflare.":"کلاینت سریع و سبک iOS با پشتیبانی مستقیم از VLESS و VMess و Trojan روی Cloudflare.","File JSON is not valid.":"فایل JSON معتبر نیست.","File size is more than 16 MB.":"حجم فایل بیشتر از ۱۶ مگابایت است.","Fingerprint TLS":"اثر انگشت TLS","FlClash / Clash Meta":"FlClash / Clash Meta","Flclash A client GUI Cross-platform for clash core is.":"FlClash یک کلاینت گرافیکی چندسکویی برای هسته Clash است.","Follow today usage, this month, and per-protocol traffic details.":"مصرف امروز، این ماه و جزئیات ترافیک هر پروتکل را دنبال کنید.","For a personal quota and usage display in the app, use that user link from the":"برای سهمیه شخصی و نمایش مصرف در برنامه، از لینک آن کاربر در بخش","For your own network result, VPN Turn it off and test this panel and config with mobile or fixed internet.":"برای نتیجه شبکه خودتان، VPN را خاموش کنید و این پنل و کانفیگ را با اینترنت موبایل یا ثابت تست کنید.","Global Server":"سرور جهانی","High Jitter":"جیتر بالا","Host memory":"حافظه میزبان","Host uptime":"زمان روشن بودن میزبان","If the app did not open, check it is installed and open the page in the device main browser, such as Safari or Chrome, open it. You can also enter the link below in the app subscriptions section.":"اگر برنامه باز نشد، نصب بودنش را بررسی کنید و صفحه را در مرورگر اصلی دستگاه، مثل Safari یا Chrome، باز کنید. می‌توانید لینک زیر را هم در بخش اشتراک‌های برنامه وارد کنید.","Invalid response":"پاسخ نامعتبر","Invalid subscription URL":"نشانی اشتراک نامعتبر است","Irancell and Rightel":"ایرانسل و رایتل","Last check:":"آخرین بررسی:","Last fetched:":"آخرین دریافت:","Link or Outbound Outbound server":"لینک یا سرور خروجی","Live scan of clean Cloudflare edges, ranking by ping and jitter, and bulk config creation combining protocols 0-RTT WS, HTTPUpgrade and XHTTP matched to the target operator.":"اسکن زنده لبه‌های تمیز Cloudflare، رتبه‌بندی با پینگ و جیتر و ساخت گروهی کانفیگ با ترکیب پروتکل‌های 0-RTT و WS و HTTPUpgrade و XHTTP متناسب با اپراتور هدف.","Main protocols":"پروتکل‌های اصلی","More actions":"عملیات بیشتر","Needs check":"نیاز به بررسی","New account ·":"حساب جدید ·","No active engine":"موتور فعالی نیست","No complete valid response was received from the server.":"پاسخ کامل و معتبری از سرور دریافت نشد.","No config matched this filter.":"کانفیگی با این فیلتر پیدا نشد.","No config to copy.":"کانفیگی برای کپی نیست.","No config with these specs was found.":"کانفیگی با این مشخصات پیدا نشد.","No new version has been received yet.":"هنوز نسخه جدیدی دریافت نشده است.","No user matched this filter.":"کاربری با این فیلتر پیدا نشد.","Not available":"در دسترس نیست","Not checked yet":"هنوز بررسی نشده","Not done yet":"هنوز انجام نشده","Not set yet":"هنوز تنظیم نشده","Nothing matched this search.":"چیزی با این جستجو پیدا نشد.","Official release SingBox Linux is a command-line tool and has no app-open link. Download the profile file and with SingBox run it.":"نسخه رسمی SingBox لینوکس ابزار خط فرمان است و لینک باز کردن برنامه ندارد. فایل پروفایل را دانلود و با SingBox اجرا کنید.","One link to import all configs into your preferred app.":"یک لینک برای وارد کردن همه کانفیگ‌ها به برنامه دلخواه شما.","Open connections":"اتصال‌های باز","Open connections will be closed. An active user can reconnect.":"اتصال‌های باز بسته می‌شوند. کاربر فعال می‌تواند دوباره وصل شود.","Opening subscription, validity «First connection» does not start it.":"باز کردن اشتراک، اعتبار «اولین اتصال» را شروع نمی‌کند.","Outbound server name":"نام سرور خروجی","Output copied.":"خروجی کپی شد.","Output format":"قالب خروجی","Panel available":"پنل در دسترس است","Panel outbound connection":"اتصال خروجی پنل","Panel update status":"وضعیت به‌روزرسانی پنل","Path WS / HTTPUpgrade":"مسیر WS / HTTPUpgrade","Permanent delete":"حذف دائمی","Permanently delete user":"حذف دائمی کاربر","Previous version restored":"نسخه قبلی بازیابی شد","Problem with the public address":"مشکل در آدرس عمومی","Protocol filter":"فیلتر پروتکل","Public address, DNS, certificate HTTPS and the connection entry are checked from the server side.":"آدرس عمومی، DNS، گواهی HTTPS و ورودی اتصال از سمت سرور بررسی می‌شوند.","Quality score":"امتیاز کیفیت","Quota usage":"مصرف سهمیه","Raw links":"لینک‌های خام","Ready output":"خروجی آماده","Ready to update":"آماده به‌روزرسانی","Receiving the response was cancelled.":"دریافت پاسخ لغو شد.","Remaining volume":"حجم باقی‌مانده","Renew validity":"تمدید اعتبار","Replace connection details":"جایگزینی جزئیات اتصال","Replace subscription link":"جایگزینی لینک اشتراک","Reset usage":"بازنشانی مصرف","Restore user":"بازیابی کاربر","Route through another server":"مسیریابی از سرور دیگر","Save Outbound":"ذخیره خروجی","Save and add to subscription":"ذخیره و افزودن به اشتراک","Search name, IP or protocol…":"جستجوی نام، IP یا پروتکل…","Search name, IP, port or fingerprint…":"جستجوی نام، IP، پورت یا اثر انگشت…","Server check OK":"بررسی سرور موفق بود","Server ping":"پینگ سرور","Shadowrocket A rule-based proxy tool for iOS is.":"Shadowrocket یک ابزار پروکسی قانون‌محور برای iOS است.","Show QR Subscription link":"نمایش کد QR لینک اشتراک","Show in list and subscription":"نمایش در فهرست و اشتراک","Showing first 100 rows of":"نمایش ۱۰۰ ردیف اول از","Sing-box JSON":"JSON سینگ‌باکس","Sing-box Provides a client for secure traffic routing.":"Sing-box کلاینتی برای مسیریابی امن ترافیک ارائه می‌دهد.","Smart configs cleaned up.":"کانفیگ‌های هوشمند پاک‌سازی شدند.","Starting the update…":"در حال شروع به‌روزرسانی…","Subscription links":"لینک‌های اشتراک","Subscription page ↗":"صفحه اشتراک ↗","Subscription unavailable":"اشتراک در دسترس نیست","Target operator profile":"پروفایل اپراتور هدف","Tehran time":"به وقت تهران","Telegram channel TodaysignVPN":"کانال تلگرام TodaysignVPN","The entered days are added to the remaining validity. Zero means unlimited time.":"روزهای واردشده به اعتبار باقی‌مانده اضافه می‌شوند. صفر یعنی زمان نامحدود.","The panel is updating":"پنل در حال به‌روزرسانی است","The previous subscription link is invalidated. Already fetched configs remain valid.":"لینک اشتراک قبلی باطل می‌شود. کانفیگ‌های دریافت‌شده معتبر می‌مانند.","The subscription link is not ready yet.":"لینک اشتراک هنوز آماده نیست.","The user link and connection are disabled. Data can be restored from the archive.":"لینک و اتصال کاربر غیرفعال شدند. داده از بایگانی قابل بازیابی است.","There is no config to copy.":"کانفیگی برای کپی وجود ندارد.","This button for":"این دکمه برای","This user connections will be closed and no new connection is accepted until re-enabled.":"اتصال‌های این کاربر بسته می‌شوند و تا فعال‌سازی دوباره اتصال جدیدی پذیرفته نمی‌شود.","Timed out waiting for the server response.":"زمان انتظار پاسخ سرور تمام شد.","To show configs and copy buttons, JavaScript enable it in the browser. Apps VPN can receive this link directly.":"برای نمایش کانفیگ‌ها و دکمه‌های کپی، JavaScript را در مرورگر فعال کنید. برنامه‌های VPN می‌توانند این لینک را مستقیم دریافت کنند.","Today usage":"مصرف امروز","Todaysign Panel":"پنل Today Sign","Todaysign Server":"سرور Today Sign","Total recorded upload and download bytes of the configs. The monthly period starts at 00:00 UTC starts on the first day of the month.":"مجموع بایت‌های آپلود و دانلود ثبت‌شده کانفیگ‌ها. دوره ماهانه از ساعت ۰۰:۰۰ UTC روز اول ماه شروع می‌شود.","Unlimited time":"زمان نامحدود","Update completed successfully.":"به‌روزرسانی با موفقیت انجام شد.","Update did not complete":"به‌روزرسانی کامل نشد","Update to":"به‌روزرسانی به","Usage chart":"نمودار مصرف","User created.":"کاربر ساخته شد.","User deleted.":"کاربر حذف شد.","User management":"مدیریت کاربران","User quota usage":"مصرف سهمیه کاربر","User updated.":"کاربر به‌روزرسانی شد.","V2rayN A client V2Ray for Windows with a graphical interface.":"V2rayN یک کلاینت V2Ray برای ویندوز با رابط گرافیکی است.","V2rayNG A client V2Ray is for Android devices.":"V2rayNG یک کلاینت V2Ray برای دستگاه‌های اندرویدی است.","Validate settings":"اعتبارسنجی تنظیمات","Validity end":"پایان اعتبار","Validity end:":"پایان اعتبار:","Validity ended":"اعتبار تمام شده","Volume ended":"حجم تمام شده","Xray Fragment · Iran anti-filter":"Xray Fragment · ضد فیلتر ایران","Xray TLS Fragment":"قطعه‌بندی TLS ایکس‌ری","Xray TLS Fragment JSON":"JSON قطعه‌بندی TLS ایکس‌ری","You have not created a custom config yet. Create the first one with the form beside this page or the smart builder below.":"هنوز کانفیگ سفارشی نساخته‌اید. اولین را با فرم کنار این صفحه یا سازنده هوشمند پایین بسازید.","Your account":"حساب شما","Your custom configs":"کانفیگ‌های سفارشی شما","Your operating system":"سیستم‌عامل شما","Your panel is up to date.":"پنل شما به‌روز است.","clean IPs scanned and ranked successfully.":"آی‌پی تمیز با موفقیت اسکن و رتبه‌بندی شد.","copied to clipboard.":"در حافظه کپی شد.","copy it. FlClash Does not show the unlimited subscription volume bar.":"کپی کنید. FlClash نوار حجم نامحدود اشتراک را نشان نمی‌دهد.","days from first connection":"روز از اولین اتصال","is. Open the page on the same device with installed":"است. صفحه را روی همان دستگاهی که برنامه نصب است باز کنید","must match the server domain and certificate.":"باید با دامنه و گواهی سرور مطابقت داشته باشد.","open it.":"بازش کنید.","panel has been released.":"پنل منتشر شده است.","with the app VPN scan it yourself.":"با برنامه VPN خودتان اسکن کنید.","» Remove from list and subscription? The connection account is kept.":"» از فهرست و اشتراک حذف شود؟ حساب اتصال نگه داشته می‌شود.","≈ means the interval boundary in old hourly history is approximate.":"≈ یعنی مرز بازه در تاریخچه ساعتی قدیمی تقریبی است.","⚡ Smart build and add to subscription":"⚡ ساخت هوشمند و افزودن به اشتراک","🔍 Scan IPclean and jitter":"🔍 اسکن آی‌پی تمیز و جیتر","Admin session ended; sign in to the panel again.":"نشست مدیر تمام شده است؛ دوباره وارد پنل شوید.","Admin session has ended; sign in to the panel again.":"نشست مدیر تمام شده است؛ دوباره وارد پنل شوید.","Automatic copy failed; select and copy the output text.":"کپی خودکار ناموفق بود؛ متن خروجی را انتخاب و کپی کنید.","Connection to the server was lost; check your connection.":"اتصال به سرور قطع شد؛ اتصال خود را بررسی کنید.","Data was not updated; showing the last fetch. Retrying.":"داده به‌روز نشد؛ آخرین دریافت نمایش داده می‌شود. در حال تلاش دوباره.","Failed to load data; try again.":"بارگذاری داده ناموفق بود؛ دوباره تلاش کنید.","Failed to receive the server response (HTTP":"دریافت پاسخ سرور ناموفق بود (HTTP","Fixed internet (Mokhaberat/Shatel)":"اینترنت ثابت (مخابرات/شاتل)","Good":"خوب","unstable":"ناپایدار","Interval not started or no history recorded":"بازه شروع نشده یا تاریخچه‌ای ثبت نشده است","Internet is offline; showing the last fetched data.":"اینترنت قطع است؛ آخرین داده دریافت‌شده نمایش داده می‌شود.","Panel traffic rate in the last sampling interval; usually one second":"نرخ ترافیک پنل در آخرین بازه نمونه‌برداری؛ معمولاً یک ثانیه","Preparing the new version; the current panel is still active…":"در حال آماده‌سازی نسخه جدید؛ پنل فعلی هنوز فعال است…","Direct connection":"اتصال مستقیم","Route via":"مسیریابی از طریق","Unlimited":"نامحدود","Waiting for first connection":"در انتظار اولین اتصال","Enabled in subscription":"فعال در اشتراک","Disabled in subscription":"غیرفعال در اشتراک","Transport not available":"انتقال در دسترس نیست","variant":"نوع","DELETE":"حذف","Type DELETE to confirm":"برای تأیید DELETE را تایپ کنید"
  };
  const store = {
    get(k){ try { return localStorage.getItem(k); } catch { return null; } },
    set(k,v){ try { localStorage.setItem(k,v); } catch {} }
  };
  let theme = store.get('todaysign-theme') || 'light';
  if (theme === 'cozy') theme = 'light';
  if (!THEMES.includes(theme)) theme = 'light';
  let lang = store.get('todaysign-lang') || ((navigator.language||'').toLowerCase().startsWith('fa') ? 'fa' : 'en');
  const mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
  function applyTheme(){
    const eff = theme === 'auto' ? (mq && mq.matches ? 'dark' : 'light') : theme;
    document.documentElement.setAttribute('data-theme', eff);
    document.body && document.body.setAttribute('data-theme', eff);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', eff==='dark' ? '#121110' : eff==='ocean' ? '#EDF3F5' : eff==='forest' ? '#EFF3EC' : '#F5F2EC');
    document.querySelectorAll('.ts-theme-select').forEach(s => { s.value = theme; });
  }
  if (mq && mq.addEventListener) mq.addEventListener('change', applyTheme);
  const faDigits = s => s.replace(/[0-9]/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
  function jalali(s){
    return s.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m,y,mo,d) => {
      try { return faDigits(new Intl.DateTimeFormat('fa-IR-u-ca-persian',{year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(Date.UTC(+y,+mo-1,+d)))); }
      catch { return m; }
    });
  }
  function translateText(t){
    const trimmed = t.trim();
    if (!trimmed) return t;
    if (FA[trimmed]) return t.replace(trimmed, FA[trimmed]);
    let out = trimmed
      .replace(/^Last check: (.+)$/, 'آخرین بررسی: $1')
      .replace(/^Last fetched: (.+)$/, 'آخرین دریافت: $1')
      .replace(/^Current validity: (.+)$/, 'اعتبار فعلی: $1')
      .replace(/^Validity end: (.+)$/, 'پایان اعتبار: $1')
      .replace(/^Update to (.+)$/, 'به‌روزرسانی به $1')
      .replace(/^version (.+) panel has been released\.$/, 'نسخه $1 پنل منتشر شده است.')
      .replace(/^Showing first 100 rows of (.+)$/, 'نمایش ۱۰۰ ردیف اول از $1')
      .replace(/^(.+) copied to clipboard\.$/, '$1 در حافظه کپی شد.')
      .replace(/^(\d+) clean IPs scanned and ranked successfully\.$/, '$1 آی‌پی تمیز با موفقیت اسکن و رتبه‌بندی شد.')
      .replace(/^Edit (.+)$/, 'ویرایش $1')
      .replace(/^Delete (.+)\?$/, 'حذف $1؟')
      .replace(/^Failed to load gate status: (.+)$/, 'بارگذاری وضعیت درگاه ناموفق بود: $1')
      .replace(/^Check failed: (.+)$/, 'بررسی ناموفق بود: $1');
    out = jalali(out);
    return t.replace(trimmed, out);
  }
  const skip = el => !el || el.closest('script,style,code,pre,[dir="ltr"],input,textarea,.ts-switchers');
  function translateTree(root){
    if (lang !== 'fa' || !root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const n of nodes){
      if (skip(n.parentElement)) continue;
      const v = translateText(n.nodeValue);
      if (v !== n.nodeValue) n.nodeValue = v;
    }
    root.querySelectorAll && root.querySelectorAll('[placeholder],[title],[aria-label]').forEach(el => {
      if (skip(el)) return;
      for (const a of ['placeholder','title','aria-label']){
        const v = el.getAttribute(a);
        if (v && FA[v.trim()]) el.setAttribute(a, FA[v.trim()]);
      }
    });
    if (FA[document.title]) document.title = FA[document.title];
  }
  function applyLang(){
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'fa' ? 'rtl' : 'ltr';
    document.querySelectorAll('.ts-lang-select').forEach(s => { s.value = lang; });
    if (lang === 'fa') translateTree(document.body);
  }
  let observer = null;
  function watch(){
    if (observer || !document.body) return;
    observer = new MutationObserver(muts => {
      if (lang !== 'fa') return;
      for (const m of muts){
        if (m.type === 'characterData' && m.target.parentElement && !skip(m.target.parentElement)){
          const v = translateText(m.target.nodeValue);
          if (v !== m.target.nodeValue) m.target.nodeValue = v;
        }
        for (const n of m.addedNodes){
          if (n.nodeType === 1) translateTree(n);
          else if (n.nodeType === 3 && n.parentElement && !skip(n.parentElement)){
            const v = translateText(n.nodeValue);
            if (v !== n.nodeValue) n.nodeValue = v;
          }
        }
      }
    });
    observer.observe(document.body, {childList:true, subtree:true, characterData:true});
  }
  function switchers(){
    const wrap = document.createElement('span');
    wrap.className = 'ts-switchers';
    const tLabel = lang === 'fa' ? 'تم' : 'Theme', lLabel = lang === 'fa' ? 'زبان' : 'Language';
    wrap.innerHTML = '<select class="ts-theme-select" aria-label="'+tLabel+'">' +
      THEMES.map(t => '<option value="'+t+'">'+(lang==='fa' ? FA[t[0].toUpperCase()+t.slice(1)] : t[0].toUpperCase()+t.slice(1))+'</option>').join('') +
      '</select><select class="ts-lang-select" aria-label="'+lLabel+'"><option value="en">English</option><option value="fa">فارسی</option></select>';
    wrap.querySelector('.ts-theme-select').addEventListener('change', e => { theme = e.target.value; store.set('todaysign-theme', theme); applyTheme(); });
    wrap.querySelector('.ts-lang-select').addEventListener('change', e => { lang = e.target.value; store.set('todaysign-lang', lang); location.reload(); });
    return wrap;
  }
  function mount(){
    applyTheme(); applyLang(); watch();
    if (document.querySelector('.ts-switchers')) return;
    const host = document.querySelector('.top-actions') || document.querySelector('.subscription-header, .sub-header, header');
    const sw = switchers();
    if (host) host.prepend(sw);
    else { sw.classList.add('ts-switchers-float'); document.body.appendChild(sw); }
    applyTheme(); applyLang();
    const legacy = document.getElementById('themeToggleBtn');
    if (legacy) legacy.addEventListener('click', e => {
      e.stopImmediatePropagation(); e.preventDefault();
      theme = theme === 'dark' ? 'light' : 'dark'; store.set('todaysign-theme', theme); applyTheme();
    }, true);
  }
  applyTheme();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
  window.TodaysignUI = { get theme(){return theme;}, get lang(){return lang;}, setTheme(t){ if(THEMES.includes(t)){theme=t;store.set('todaysign-theme',t);applyTheme();} }, setLang(l){ lang=l; store.set('todaysign-lang',l); location.reload(); } };
})();
