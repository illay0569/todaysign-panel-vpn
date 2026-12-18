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
    'Overview':'نمای کلی','Subscriptions':'اشتراک‌ها','Configs':'کانفیگ‌ها','Customize':'شخصی‌سازی','Users':'کاربران','Traffic usage':'مصرف ترافیک','Management space':'فضای مدیریت','Quick access':'دسترسی سریع','Smart connection control':'مدیریت هوشمند اتصال','Main menu':'منوی اصلی','Mobile navigation':'ناوبری موبایل','Open menu':'باز کردن منو','Close menu':'بستن منو','Panel admin':'مدیر پنل','Connecting':'در حال اتصال','Check for updates':'بررسی به‌روزرسانی','Panel overview':'نمای کلی پنل','YOUR NETWORK, AT A GLANCE':'شبکه شما، در یک نگاه','YOUR CONNECTION, SIMPLIFIED':'اتصال شما، ساده و راحت','Connection status, services and traffic usage; all at a glance.':'وضعیت اتصال، سرویس‌ها و مصرف ترافیک؛ همه در یک نگاه.','Update':'به‌روزرسانی','Update stats':'به‌روزرسانی آمار','Update data':'به‌روزرسانی داده','Connection start':'شروع اتصال','Copy the subscription link and in the app VPN enter it yourself.':'لینک اشتراک را کپی کنید و در برنامه VPN وارد کنید.','Get subscription':'دریافت اشتراک','View configs':'مشاهده کانفیگ‌ها','One link, all connections':'یک لینک، همه اتصال‌ها','One link for all your connections.':'یک لینک برای همه اتصال‌های شما.','Smart subscription':'اشتراک هوشمند','Panel shared subscription link':'لینک اشتراک مشترک پنل','Copy link':'کپی لینک','Copy':'کپی','Copy subscription link':'کپی لینک اشتراک','Copy all configs':'کپی همه کانفیگ‌ها','Copy shown items':'کپی موارد نمایشی','Copy filtered link':'کپی لینک فیلترشده','Open subscription page ↗':'باز کردن صفحه اشتراک ↗','Subscription link':'لینک اشتراک','Single subscription link':'لینک اشتراک تکی','Automatic app detection':'تشخیص خودکار برنامه','Operator filter':'فیلتر اپراتور','Subscription format':'قالب اشتراک','All operators':'همه اپراتورها','All protocols':'همه پروتکل‌ها','All configs':'همه کانفیگ‌ها','All users':'همه کاربران','All':'همه','Direct filter without changing saved configs':'فیلتر مستقیم بدون تغییر کانفیگ‌های ذخیره‌شده','⚡ Custom subscription link builder (operator and format)':'⚡ سازنده لینک اشتراک سفارشی (اپراتور و قالب)','Search configs':'جستجوی کانفیگ','Search user':'جستجوی کاربر','Search name or note…':'جستجوی نام یا یادداشت…','Active':'فعال','Disabled':'غیرفعال','Expired':'منقضی‌شده','Volume exhausted':'حجم تمام شده','Volume or time ended':'حجم یا زمان تمام شده','Valid accounts':'حساب‌های معتبر','Total users':'کل کاربران','Connected account':'حساب متصل','Account has validity; not necessarily connected':'حساب اعتبار دارد؛ لزوماً متصل نیست','Each account counts once; a shared link is one account, not a number of devices or people.':'هر حساب یک بار شمرده می‌شود؛ لینک مشترک یک حساب است، نه تعداد دستگاه یا نفر.','Live':'زنده','Live speed':'سرعت زنده','Live speed of all configs':'سرعت زنده همه کانفیگ‌ها','Download':'دانلود','Upload':'آپلود','Download today (UTC)':'دانلود امروز (UTC)','Upload today (UTC)':'آپلود امروز (UTC)','This month':'این ماه','This month usage':'مصرف این ماه','Month download':'دانلود ماه','Month upload':'آپلود ماه','Month total':'مجموع ماه','Remaining monthly cap':'سقف ماهانه باقی‌مانده','Recorded usage chart':'نمودار مصرف ثبت‌شده','Chart range':'بازه نمودار','7 days':'۷ روز','Today':'امروز','All time':'همه زمان','Usage in Tehran time; the chart fills as traffic passes.':'مصرف به وقت تهران؛ نمودار با عبور ترافیک پر می‌شود.','Usage details →':'جزئیات مصرف →','Last 60 seconds':'۶۰ ثانیه گذشته','Last update':'آخرین به‌روزرسانی','Waiting for traffic':'در انتظار ترافیک','Waiting for check':'در انتظار بررسی','Waiting for first connection':'در انتظار اولین اتصال','Ready to check':'آماده بررسی','Check again':'بررسی دوباره','Check public connection':'بررسی اتصال عمومی','Check address and connection':'بررسی آدرس و اتصال','Checking…':'در حال بررسی…','Checking public address and connection…':'در حال بررسی آدرس عمومی و اتصال…','Check failed':'بررسی ناموفق بود','Connection check finished.':'بررسی اتصال تمام شد.','Connection check failed.':'بررسی اتصال ناموفق بود.','You are offline; reconnect and try the check again.':'آفلاین هستید؛ دوباره وصل شوید و بررسی را تکرار کنید.','Server details':'جزئیات سرور','Server location':'موقعیت سرور','Connection port':'پورت اتصال','Connection engines':'موتورهای اتصال','Secure tunnel':'تونل امن','Open tunnel':'تونل باز','System resources':'منابع سیستم','CPU capacity':'ظرفیت پردازنده','Panel CPU usage':'مصرف پردازنده پنل','RAM':'حافظه','Runtime memory':'حافظه اجرایی','Runtime uptime':'زمان روشن بودن','Panel uptime':'زمان روشن بودن پنل','Hosting':'میزبانی','Available protocols':'پروتکل‌های موجود','VLESS Encryption':'رمزنگاری VLESS','Encrypt plain (no-TLS) VLESS configs so current Xray apps accept them. TLS configs are unchanged; sing-box apps keep the plain variant.':'کانفیگ‌های VLESS بدون TLS را رمزنگاری می‌کند تا برنامه‌های جدید Xray آن‌ها را بپذیرند. کانفیگ‌های TLS بدون تغییر می‌مانند؛ برنامه‌های sing-box نسخه ساده را نگه می‌دارند.','Active: plain VLESS links carry VLESS Encryption. Refresh the subscription in the app.':'فعال است: لینک‌های VLESS ساده دارای رمزنگاری VLESS هستند. اشتراک را در برنامه به‌روزرسانی کنید.','On, but the Xray encryption engine is not running; plain links are served for now.':'روشن است، اما موتور رمزنگاری Xray اجرا نمی‌شود؛ فعلاً لینک‌های ساده ارائه می‌شوند.','Off: plain VLESS links are served (current Xray apps may refuse them on a public address).':'خاموش است: لینک‌های VLESS ساده ارائه می‌شوند (برنامه‌های جدید Xray ممکن است آن‌ها را روی آدرس عمومی رد کنند).','Fixed by the ENABLE_VLESS_ENCRYPTION environment variable on this host.':'با متغیر محیطی ENABLE_VLESS_ENCRYPTION روی این میزبان ثابت شده است.','Available configs':'کانفیگ‌های موجود','configs available':'کانفیگ موجود','Configs, at your disposal':'کانفیگ‌ها، در اختیار شما','Take them all at once or copy only the connection you want.':'همه را یکجا بگیرید یا فقط اتصال دلخواه را کپی کنید.','Showing a config does not mean the connection works; check the engine status too.':'نمایش کانفیگ به معنی کار کردن اتصال نیست؛ وضعیت موتور را هم بررسی کنید.','Support for each config depends on your chosen app.':'پشتیبانی هر کانفیگ به برنامه انتخابی شما بستگی دارد.','Code QR':'کد QR','Scan code QR':'اسکن کد QR','Show code QR':'نمایش کد QR','Close code QR':'بستن کد QR','Close':'بستن','Cancel':'انصراف','Apply change':'اعمال تغییر','Save user':'ذخیره کاربر','Create new user':'ساخت کاربر جدید','＋ Create user':'＋ ساخت کاربر','Add new users':'افزودن کاربر جدید','User name':'نام کاربر','e.g. Ali Rezaei':'مثلاً علی رضایی','Allowed volume (GiB)':'حجم مجاز (گیگابایت)','Validity duration (days)':'مدت اعتبار (روز)','Validity start':'شروع اعتبار','from creation or duration change':'از زمان ساخت یا تغییر مدت','from first connection':'از اولین اتصال','Automatic volume reset (days)':'بازنشانی خودکار حجم (روز)','User is enabled':'کاربر فعال است','User allowed protocols':'پروتکل‌های مجاز کاربر','Admin private note':'یادداشت خصوصی مدیر','Description or order details':'توضیحات یا جزئیات سفارش','is not shown on the subscription page.':'در صفحه اشتراک نمایش داده نمی‌شود.','Independent users; zero volume and time mean unlimited.':'کاربران مستقل؛ حجم و زمان صفر یعنی نامحدود.','0 = Unlimited; total upload and download of all connections.':'۰ = نامحدود؛ مجموع آپلود و دانلود همه اتصال‌ها.','0 = Unlimited time.':'۰ = زمان نامحدود.','0 = No automatic reset. Validity time is not extended.':'۰ = بدون بازنشانی خودکار. زمان اعتبار تمدید نمی‌شود.','Archive':'بایگانی','Filter user status':'فیلتر وضعیت کاربر','Renewal days (0 = unlimited)':'روزهای تمدید (۰ = نامحدود)','Close user form':'بستن فرم کاربر','Close user actions':'بستن عملیات کاربر','Full panel backup':'پشتیبان کامل پنل','Users backup':'پشتیبان کاربران','Backup file JSON':'فایل پشتیبان JSON','Restore backup':'بازیابی پشتیبان','Restore users backup':'بازیابی پشتیبان کاربران','Validate file':'اعتبارسنجی فایل','Close restore':'بستن بازیابی','Panel update':'به‌روزرسانی پنل','Current version':'نسخه فعلی','Latest version':'آخرین نسخه','Checking version…':'در حال بررسی نسخه…','View update':'مشاهده به‌روزرسانی','Update todaysign':'به‌روزرسانی Today Sign','Remind me later':'بعداً یادآوری کن','Close update':'بستن به‌روزرسانی','Release notes ↗':'یادداشت‌های انتشار ↗','Log out of panel':'خروج از پنل','Telegram channel':'کانال تلگرام','Join Today Sign':'به Today Sign بپیوندید','Stay with Today Sign':'با Today Sign بمانید','With Today Sign, always connected':'با Today Sign، همیشه متصل','News and connection guides on the Telegram channel':'اخبار و راهنمای اتصال در کانال تلگرام','News, guides and updates on the Telegram channel':'اخبار، راهنماها و به‌روزرسانی‌ها در کانال تلگرام','One simple connection, a world without borders.':'یک اتصال ساده، جهانی بدون مرز.','Loading…':'در حال بارگذاری…','Loading data…':'در حال بارگذاری داده…','Loading stats…':'در حال بارگذاری آمار…','Loading status…':'در حال بارگذاری وضعیت…','Loading server status…':'در حال بارگذاری وضعیت سرور…','Loading configs…':'در حال بارگذاری کانفیگ‌ها…','Not set':'تنظیم نشده','Now':'اکنون','Maximum count':'حداکثر تعداد','Connection summary':'خلاصه اتصال','Direct links':'لینک‌های مستقیم','App-compatible link':'لینک سازگار با برنامه','Applications':'برنامه‌ها','Add subscription':'افزودن اشتراک','Download profile':'دانلود پروفایل','Your subscription':'اشتراک شما','Your subscription | Todaysign Panel':'اشتراک شما | پنل Today Sign','Todaysign Panel | Connection management':'پنل Today Sign | مدیریت اتصال','Connect with your preferred app':'با برنامه دلخواهتان متصل شوید','Install the app and enter the subscription link in the add-subscription section.':'برنامه را نصب کنید و لینک اشتراک را در بخش افزودن اشتراک وارد کنید.','If the app was not detected automatically':'اگر برنامه به‌صورت خودکار تشخیص داده نشد','Some apps do not send their name when fetching the subscription. Choose the right format and copy the compatible link.':'بعضی برنامه‌ها هنگام دریافت اشتراک نامشان را نمی‌فرستند. قالب درست را انتخاب و لینک سازگار را کپی کنید.','Subscription sections':'بخش‌های اشتراک','Usage stats · App guides · Copy configs individually':'آمار مصرف · راهنمای برنامه‌ها · کپی تکی کانفیگ‌ها','⚡ Test your internet ping and jitter':'⚡ تست پینگ و جیتر اینترنت شما','⚡ Browser ping and jitter test':'⚡ تست پینگ و جیتر مرورگر','Gaming and low ping':'بازی و پینگ پایین','Copied.':'کپی شد.','Copy failed.':'کپی ناموفق بود.','Data updated.':'داده به‌روز شد.','Changes applied.':'تغییرات اعمال شد.','Failed to load data.':'بارگذاری داده ناموفق بود.','Delete':'حذف','Edit':'ویرایش','Enable':'فعال کردن','Disable':'غیرفعال کردن','Archive user':'بایگانی کاربر','Apply and restart':'اعمال و راه‌اندازی مجدد','Advanced connection settings':'تنظیمات پیشرفته اتصال','Config name':'نام کانفیگ','Connection link':'لینک اتصال','Create custom config':'ساخت کانفیگ سفارشی','New config':'کانفیگ جدید','No config available.':'کانفیگی موجود نیست.','Excellent':'عالی','Good':'خوب','Home':'خانه','Panel':'پنل','Config':'کانفیگ','Dark theme':'تم تیره','Warm theme':'تم گرم','Enable dark theme':'فعال کردن تم تیره','Enable warm theme':'فعال کردن تم گرم','Dark theme enabled.':'تم تیره فعال شد.','Warm theme enabled.':'تم گرم فعال شد.','Sign in':'ورود','Setup':'راه‌اندازی','Welcome back':'خوش برگشتید','Start a fresh connection':'شروع یک اتصال تازه','Panel setup':'راه‌اندازی پنل','Sign in to panel':'ورود به پنل','Password':'رمز عبور','Repeat password':'تکرار رمز عبور','Show password':'نمایش رمز عبور','Your password':'رمز عبور شما','At least 8 characters':'حداقل ۸ نویسه','Enter the password again':'رمز عبور را دوباره وارد کنید','Create password and sign in':'ساخت رمز و ورود','Sign in to Todaysign Panel':'ورود به پنل Today Sign','Setup key':'کلید راه‌اندازی','The password is not correct.':'رمز عبور درست نیست.','Passwords do not match.':'رمزها یکسان نیستند.','Password must be at least 8 characters.':'رمز عبور باید حداقل ۸ نویسه باشد.','Too many failed attempts; try again in 15 minutes.':'تلاش ناموفق زیاد؛ ۱۵ دقیقه دیگر دوباره امتحان کنید.','Theme':'تم','Language':'زبان','Light':'روشن','Dark':'تیره','Ocean':'اقیانوسی','Forest':'جنگلی','Auto':'خودکار','English':'English','Persian':'فارسی'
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
    let out = jalali(t);
    return out;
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
      for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) translateTree(n);
    });
    observer.observe(document.body, {childList:true, subtree:true});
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
