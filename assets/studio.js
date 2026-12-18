(() => {
  const el = (tag, cls, value) => { const e = document.createElement(tag); if (cls) e.className = cls; if (value !== undefined) e.textContent = value; return e; };
  function init(root, base) {
    if (!root || root.dataset.studioReady) return; root.dataset.studioReady = 'true';
    let data = null, editing = null, result = null, loading = false, mutating = false;
    root.classList.add('studio-shell');
    const intro = el('div', 'studio-intro'), introCopy = el('div'); introCopy.append(el('h2', '', 'Config, your style'), el('p', '', 'Automatic configs are ready. Create a personal connection here and add it to the same subscription.')); intro.append(introCopy, el('span', 'studio-badge', 'CONFIG STUDIO')); root.append(intro);
    const error = el('div', 'studio-message'); error.hidden = true; error.setAttribute('role', 'alert'); root.append(error);
    const layout = el('div', 'studio-layout'), editor = el('section', 'studio-card'), saved = el('section', 'studio-card');
    const form = el('form'), formTitle = el('h3', '', 'Create custom config'), grid = el('div', 'studio-grid'), advanced = el('details', 'studio-advanced'), advancedGrid = el('div', 'studio-grid'); advanced.append(el('summary', '', 'Advanced connection settings'), advancedGrid);
    const fields = {}, field = (key, caption, type, parent = grid, options, help = '') => {
      const wrapper = el('label', 'studio-field' + (key === 'name' || key === 'variant' || key === 'accountId' ? ' full' : '')); wrapper.append(el('span', '', caption));
      const input = el(type === 'select' ? 'select' : 'input'); if (type !== 'select') input.type = type;
      input.id = 'admin-studio-' + key; input.name = key; input.autocomplete = 'off';
      if (type === 'select') for (const [value, name] of options || []) { const o = el('option', '', name); o.value = value; input.append(o); }
      if (['server', 'port', 'host', 'sni', 'path'].includes(key)) input.dir = 'ltr';
      if (type === 'checkbox') wrapper.classList.add('studio-check'); wrapper.append(input); if (help) wrapper.append(el('small', '', help)); parent.append(wrapper); fields[key] = input; return input;
    };
    field('accountId', 'Connection account', 'select');
    field('name', 'Config name', 'text').required = true; fields.name.maxLength = 80;
    field('variant', 'Active protocol and transport', 'select').required = true;
    field('enabled', 'Show in list and subscription', 'checkbox').checked = true;
    field('server', 'Connection address (optional)', 'text', advancedGrid, null, 'Empty = Current panel address. Domain or IP The replacement must actually reach this server.');
    field('port', 'Public port (optional)', 'number', advancedGrid, null, 'Empty = Current port. A new port must already be connected to the service on the host.'); fields.port.min = 1; fields.port.max = 65535;
    field('path', 'Path WS / HTTPUpgrade', 'text', advancedGrid, null, 'Empty = Automatic path. A custom path is activated on this panel when saved.');
    field('host', 'Host Transport (optional)', 'text', advancedGrid);
    field('sni', 'SNI (optional)', 'text', advancedGrid, null, 'must match the server domain and certificate.');
    field('fingerprint', 'Fingerprint TLS', 'select', advancedGrid, [['chrome','Chrome'],['firefox','Firefox'],['safari','Safari'],['edge','Edge'],['ios','iOS'],['android','Android'],['randomized','Randomized'],['random','Random'],['360','360'],['qq','QQ'],['','No fingerprint']]);
    const actions = el('div', 'studio-actions'), preview = el('button', 'studio-button', 'Preview'), save = el('button', 'studio-button primary', 'Save and add to subscription'), cancel = el('button', 'studio-button', 'New config'); preview.type = cancel.type = 'button'; save.type = 'submit'; cancel.hidden = true; actions.append(preview, save, cancel);
    const output = el('div', 'studio-result'); output.hidden = true; const outputSelect = el('select'), text = el('textarea', 'studio-output'); outputSelect.id='admin-studio-output'; text.readOnly = true; text.setAttribute('aria-label', 'Config output');
    for (const [value, caption] of [['uri','Connection link'],['xrayJson','Outbound · Xray'],['xrayFragmentJson','Xray Fragment · Iran anti-filter'],['singboxJson','Outbound · sing-box']]) { const o = el('option', '', caption); o.value = value; outputSelect.append(o); } outputSelect.setAttribute('aria-label', 'Output format');
    const outputActions = el('div', 'studio-actions'), copy = el('button', 'studio-button', 'Copy output'), download = el('button', 'studio-button', 'Download output'), qr = el('button', 'studio-button', 'QR'); copy.type = download.type = qr.type = 'button'; outputActions.append(copy, download, qr); output.append(el('h3', '', 'Ready output'), outputSelect, text, outputActions);
    form.append(formTitle, grid, advanced, actions); editor.append(form, output);
    const savedHead = el('div', 'studio-head-row'), savedCount = el('span', 'studio-count-pill', '0 items'); savedHead.append(el('h3', '', 'Your custom configs'), savedCount);
    const listToolbar = el('div', 'studio-list-toolbar'), listSearch = el('input'); listSearch.type = 'search'; listSearch.placeholder = 'Search name, IP or protocol…'; listSearch.autocomplete = 'off'; listToolbar.append(listSearch);
    let visibleLimit = 24;
    saved.append(savedHead, el('p', '', 'Each enabled item is added to the subscription with that account details, next to the automatic configs. Turning this item off does not disable the account.'), listToolbar); const list = el('div', 'studio-list'); saved.append(list); layout.append(editor, saved); root.append(layout);
    async function request(suffix = '', method = 'GET', body) {
      const options = { method, cache:'no-store', credentials:'same-origin', headers:method === 'GET' ? {} : {'Content-Type':'application/json','X-todaysign-Req':'1'}, ...(body ? {body:JSON.stringify(body)} : {}) };
      if (window.todaysignRequestJson) return todaysignRequestJson(base + suffix, {...options,timeoutMs:120000});
      const controller = new AbortController(), timer = setTimeout(()=>controller.abort(),120000);
      try { const response = await fetch(base + suffix, {...options,signal:controller.signal}); const value = await response.json(); if (!response.ok || !value.ok) throw new Error(value.error || 'Failed to load data.'); return value; }
      finally { clearTimeout(timer); }
    }
    const message = (value, success = false) => { error.textContent = value; error.hidden = !value; error.classList.toggle('success', success); };
    const enhance = select => { select.dataset.panelSelect = ''; window.TodaysignControls?.enhance?.(select); window.TodaysignControls?.sync(select); };
    const sync = select => window.TodaysignControls?.sync(select);
    function collect() { return { accountId:fields.accountId.value, name:fields.name.value.trim(), variant:fields.variant.value, server:fields.server.value.trim(), port:fields.port.value ? Number(fields.port.value) : null, sni:fields.sni.value.trim(), host:fields.host.value.trim(), path:fields.path.value.trim(), fingerprint:fields.fingerprint.value, enabled:fields.enabled.checked, ...(editing ? {revision:editing.revision} : {}) }; }
    function updateOutput() { text.value = result?.[outputSelect.value] || 'This transport in sing-box is not supported; output Xray choose it.'; copy.disabled = download.disabled = !result?.[outputSelect.value]; qr.hidden = outputSelect.value !== 'uri'; sync(outputSelect); }
    function showResult(value) { result = value; output.hidden = false; outputSelect.value = 'uri'; updateOutput(); }
    function edit(p = null) { editing = p; form.reset(); fields.accountId.value = data.accountId; for (const key of ['name','variant','server','sni','host','path','fingerprint']) fields[key].value = p?.[key] ?? (key === 'variant' ? data.options[0]?.value || '' : key === 'fingerprint' ? 'chrome' : ''); fields.port.value = p?.port ?? ''; fields.enabled.checked = p?.enabled ?? true; formTitle.textContent = p ? 'Edit ' + p.name : 'Create custom config'; save.textContent = p ? 'Save changes' : 'Save and add to subscription'; cancel.hidden = !p; advanced.open = !!p; output.hidden = true; [fields.accountId, fields.variant, fields.fingerprint].forEach(sync); settings(); }
    function settings() { const option = data?.options.find(o=>o.value===fields.variant.value); fields.path.disabled = !['ws','httpupgrade'].includes(option?.transport); fields.sni.disabled = fields.fingerprint.disabled = !option?.tls; if(fields.path.disabled)fields.path.value=''; sync(fields.fingerprint); }
    function renderList() {
      list.replaceChildren();
      const allProfiles = data?.profiles || [];
      savedCount.textContent = allProfiles.length + ' items';
      const q = listSearch.value.trim().toLowerCase();
      const filtered = q ? allProfiles.filter(p => (p.name + ' ' + p.variant + ' ' + (p.server || '') + ' ' + (p.port || '')).toLowerCase().includes(q)) : allProfiles;
      const slice = filtered.slice(0, visibleLimit);
      for (const p of slice) {
        const card = el('article', 'studio-profile'); card.append(el('h4', '', p.name), el('small', '', p.variant + (p.server ? ' · ' + p.server + (p.port ? ':' + p.port : '') : '') + ' · ' + (!p.enabled ? 'Disabled in subscription' : !p.node ? 'Transport not available' : 'Enabled in subscription')));
        const a = el('div','studio-actions'), button = (caption, handler, cls='') => { const b = el('button','studio-button '+cls,caption); b.type='button'; b.addEventListener('click',handler); a.append(b); return b; };
        button('Edit',()=>{edit(p);fields.name.focus();}); const exportButton=button('Output / Outbound',()=>showResult(p.node)); exportButton.disabled=!p.node;if(!p.node)exportButton.dataset.unavailable='true';
        button('Delete',async()=>{if(!confirm('Config «'+p.name+'» Remove from list and subscription? The connection account is kept.'))return;await run(async()=>{await request('/profiles/'+p.id,'DELETE',{revision:p.revision});await load();edit();changed();message('Config removed from the subscription.',true);});},'studio-delete');
        card.append(a); list.append(card);
      }
      if (filtered.length > slice.length) {
        const more = el('button', 'studio-button', 'Show more (' + (filtered.length - slice.length) + ' items remaining)');
        more.type = 'button';
        more.addEventListener('click', () => { visibleLimit += 48; renderList(); });
        list.append(more);
      }
      if (!filtered.length) list.append(el('div','studio-empty', q ? 'Nothing matched this search.' : 'You have not created a custom config yet. Create the first one with the form beside this page or the smart builder below.'));
    }
    listSearch.addEventListener('input', () => { visibleLimit = 24; renderList(); });
    async function load(preserve = false) {
      if (loading) return; loading = true;
      try { data = await request('?accountId=' + encodeURIComponent(fields.accountId.value || 'shared'));
        fields.accountId.replaceChildren(); for(const a of data.accounts || [{id:data.accountId,name:'Your account'}]) {const o=el('option','',a.name);o.value=a.id;fields.accountId.append(o);}fields.accountId.value=data.accountId;
        const current=fields.variant.value; fields.variant.replaceChildren();for(const o of data.options){const opt=el('option','',o.value);opt.value=o.value;fields.variant.append(opt);}if(data.options.some(o=>o.value===current))fields.variant.value=current;
        for(const key of ['server','port','host','sni','path']) fields[key].placeholder=String(data.defaults[key]);
        [fields.accountId,fields.variant,fields.fingerprint,outputSelect].forEach(enhance); renderList(); if(!preserve)edit(); renderEgress(); preview.disabled=save.disabled=!data.options.length;
      } catch(e){message(e.message);} finally {loading=false;}
    }
    async function run(task) { if(mutating)return;mutating=true;root.querySelectorAll('button').forEach(b=>b.disabled=true);message('');try{await task();}catch(e){message(e.message);}finally{mutating=false;root.querySelectorAll('button').forEach(b=>b.disabled=false);updateOutput();settings();[fields.accountId,fields.variant,fields.fingerprint].forEach(sync);preview.disabled=save.disabled=!data?.options.length;list.querySelectorAll('[data-unavailable]').forEach(b=>b.disabled=true);} }
    const changed = () => { window.dispatchEvent(new Event('todaysign-configs-changed')); window.todaysignRefresh?.(); };
    preview.addEventListener('click',()=>{if(form.reportValidity())run(async()=>{showResult((await request('/preview','POST',collect())).node);message('Preview is ready; save to activate the path and add it to the subscription.',true);});});
    form.addEventListener('submit',e=>{e.preventDefault();run(async()=>{await request('/profiles'+(editing?'/'+editing.id:''),editing?'PATCH':'POST',collect());await load();edit();changed();message('Config saved and placed in that account subscription.',true);});});
    cancel.addEventListener('click',()=>edit());fields.accountId.addEventListener('change',()=>load());fields.variant.addEventListener('change',settings);outputSelect.addEventListener('change',updateOutput);
    copy.addEventListener('click',async()=>{try{if(window.copyTextToClipboard)await copyTextToClipboard(text.value);else{await navigator.clipboard.writeText(text.value);message('Output copied.',true);}}catch{message('Automatic copy failed; select and copy the output text.');text.select();}});
    download.addEventListener('click',()=>{const blob=new Blob([text.value],{type:outputSelect.value==='uri'?'text/plain':'application/json'}),url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download='todaysign-'+(outputSelect.value==='uri'?'config.txt':outputSelect.value==='xrayFragmentJson'?'Xray-fragment.json':outputSelect.value==='xrayJson'?'Xray-outbound.json':'SingBox-outbounds.json');a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
    qr.addEventListener('click',()=>{window.openQr?.(result.uri,result.name);});
    {
      const smartCard = el('section', 'studio-card studio-smart');
      smartCard.append(
        el('h3', '', '⚡ Smart config builder (for Iran internet · low-ping and anti-jitter)'),
        el('p', '', 'Live scan of clean Cloudflare edges, ranking by ping and jitter, and bulk config creation combining protocols 0-RTT WS, HTTPUpgrade and XHTTP matched to the target operator.')
      );
      const smGrid = el('div', 'studio-grid');
      const smIspWrap = el('label', 'studio-field'), smIsp = el('select');
      for (const [v, t] of [['all','All operators (smart mix)'],['mci','MCI (MCI · anti- DPI)'],['irancell','Irancell and Rightel (0-RTT low ping)'],['fixed','Fixed internet (Mokhaberat / Shatel / Asiatic)'],['gaming','Gaming and calls (lowest ping and jitter)']]) {
        const o = el('option', '', t); o.value = v; smIsp.append(o);
      }
      smIspWrap.append(el('span', '', 'Target operator profile'), smIsp);
      const smCountWrap = el('label', 'studio-field'), smCount = el('input');
      smCount.type = 'number'; smCount.min = 10; smCount.max = 1000; smCount.value = '300';
      smCountWrap.append(el('span', '', 'Number of smart configs (10 to 1000)'), smCount);
      const smIpsWrap = el('label', 'studio-field full'), smIps = el('input');
      smIps.type = 'text'; smIps.dir = 'ltr'; smIps.placeholder = 'optional: IPSeparate your preferred clean IPs with commas (if empty, 48 Cloudflare edges are scanned automatically)';
      smIpsWrap.append(el('span', '', 'IPcustom edge CDN (optional)'), smIps);
      smGrid.append(smIspWrap, smCountWrap, smIpsWrap);
      const smActions = el('div', 'studio-actions');
      const scanBtn = el('button', 'studio-button', '🔍 Scan IPclean and jitter'), genBtn = el('button', 'studio-button primary', '⚡ Smart build and add to subscription'), clearSmartBtn = el('button', 'studio-button studio-delete', 'Clean up smart automatic configs');
      scanBtn.type = genBtn.type = clearSmartBtn.type = 'button';
      smActions.append(scanBtn, genBtn, clearSmartBtn);
      const scanBox = el('div'); scanBox.hidden = true;
      smartCard.append(smGrid, smActions, scanBox);
      layout.prepend(smartCard);
      let lastScannedIps = [];
      const parseExtraIps = () => smIps.value.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean);
      scanBtn.addEventListener('click', () => run(async () => {
        const report = await request('/smart-scan', 'POST', { candidates: parseExtraIps() });
        scanBox.replaceChildren(); scanBox.hidden = false;
        if (!report.items?.length) {
          scanBox.append(el('p', '', report.note || 'None IP No edge gave a valid response.'));
          return;
        }
        lastScannedIps = report.items.map(x => x.ip);
        const wrap = el('div', 'studio-scan-table-wrap'), table = el('table', 'studio-scan-table');
        const thead = el('thead'), hr = el('tr');
        for (const h of ['Rank', 'IP Clean', 'Server ping', 'Jitter', 'Quality score', 'Subnet']) hr.append(el('th', '', h));
        thead.append(hr); table.append(thead);
        const tbody = el('tbody');
        for (const [idx, item] of report.items.slice(0, 12).entries()) {
          const tr = el('tr');
          const ipCell = el('td', '', item.ip); ipCell.dir = 'ltr';
          const pingCell = el('td', '', item.avgMs + ' ms'); pingCell.dir = 'ltr';
          const jitCell = el('td', '', item.jitterMs + ' ms'); jitCell.dir = 'ltr';
          const scoreCell = el('td', '', String(item.score)); scoreCell.dir = 'ltr';
          const subCell = el('td', '', item.subnet); subCell.dir = 'ltr';
          tr.append(el('td', '', '#' + (idx + 1)), ipCell, pingCell, jitCell, scoreCell, subCell);
          tbody.append(tr);
        }
        table.append(tbody); wrap.append(table);
        scanBox.append(el('p', '', report.working + ' healthy edges of ' + report.scanned + ' candidate confirmed. ' + (report.note || '')), wrap);
        message(report.working + ' clean IPs scanned and ranked successfully.', true);
      }));
      genBtn.addEventListener('click', () => run(async () => {
        const count = Math.min(1000, Math.max(1, Number(smCount.value) || 300));
        const res = await request('/smart-generate', 'POST', {
          accountId: fields.accountId.value || 'shared',
          isp: smIsp.value,
          count,
          ips: lastScannedIps.length ? (smIsp.value === 'gaming' ? lastScannedIps.slice(0, 10) : lastScannedIps) : undefined,
          candidates: parseExtraIps(),
          replaceBatch: true
        });
        await load(true); changed();
        message(res.added + ' Smart config (' + res.ipsUsed + ' clean IP) created and added to the subscription.', true);
      }));
      clearSmartBtn.addEventListener('click', () => {
        if (!confirm('Delete all auto-generated smart configs of this account? Your manual configs are kept.')) return;
        run(async () => {
          const res = await request('/bulk-clear', 'POST', { accountId: fields.accountId.value || 'shared', onlySmart: true });
          await load(true); changed();
          message(res.removed + ' Smart configs cleaned up.', true);
        });
      });
      enhance(smIsp);
    }
    let egress, egressName, egressInput, egressEnabled, egressState, apply;
    {
      egress=el('section','studio-card studio-egress');egress.append(el('h3','','Panel outbound connection'),el('p','','for routing traffic VPN This panel from another server, a connection link or a Outbound Standard Xray Enter it. Validation checks the settings structure. Applying the change restarts the panel once and current connections drop briefly.'));
      egressState=el('p');egress.append(egressState);const egGrid=el('div','studio-grid');
      const ef=(caption,input)=>{const l=el('label','studio-field full');l.append(el('span','',caption),input);egGrid.append(l);return input;};
      egressEnabled=ef('Route through another server',el('input'));egressEnabled.type='checkbox';egressEnabled.parentElement.classList.add('studio-check');
      egressName=ef('Outbound server name',el('input'));egressName.maxLength=80;
      egressInput=ef('Connection link or Outbound JSON',el('textarea'));egressInput.spellcheck=false;egressInput.autocomplete='off';egressInput.setAttribute('aria-label','Link or Outbound Outbound server');
      const ea=el('div','studio-actions');const egBody=()=>({enabled:egressEnabled.checked,name:egressName.value,input:egressInput.value,revision:data.revision});
      const check=el('button','studio-button','Validate settings'),store=el('button','studio-button primary','Save Outbound');apply=el('button','studio-button','Apply and restart');
      check.addEventListener('click',()=>run(async()=>message((await request('/egress/check','POST',egBody())).message,true)));
      store.addEventListener('click',()=>run(async()=>{await request('/egress','POST',egBody());await load(true);message('Settings saved; press restart to apply them to traffic.',true);}));
      apply.addEventListener('click',()=>run(async()=>{await request('/egress/apply','POST',{});message('The panel is restarting; refresh the page in a few seconds.',true);}));
      ea.append(check,store,apply);egress.append(egGrid,ea);layout.append(egress);
    }
    function renderEgress(){if(!egress)return;const e=data.egress;egressEnabled.checked=e.enabled;egressName.value=e.name||'';egressInput.value=e.input||'';egressState.textContent='Current status: '+(e.active?'Route via '+e.activeName:'Direct connection')+(e.restartRequired?' · Changes pending apply':'');apply.hidden=!e.restartRequired;}
    root.addEventListener('input',e=>{if(form.contains(e.target)){output.hidden=true;result=null;}});
    function visible(){return document.visibilityState==='visible'&&document.getElementById('viewStudio')?.classList.contains('active');}
    window.addEventListener('hashchange',()=>{if(visible())load();});window.addEventListener('todaysign-refresh',()=>{if(visible())load(true);});if(visible())load();
  }
  window.TodaysignStudio={init};
  const admin=document.getElementById('studioRoot');if(admin)init(admin,'/'+(location.pathname.split('/').filter(Boolean)[0]||'todaysign')+'/api/studio');
})();
