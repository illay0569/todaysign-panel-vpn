(() => {
  const $=id=>document.getElementById(id), base='/' + (location.pathname.split('/').filter(Boolean)[0] || 'todaysign') + '/api/users';
  const statuses={active:'Active',pending:'Waiting for first connection',disabled:'Disabled',expired:'Expired',limited:'Volume exhausted',archived:'Archive'};
  const fa=new Intl.NumberFormat('en-US');let users=[],editing=null,busy=false,currentAction=null;
  const node=(tag,cls,value)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(value!==undefined)e.textContent=value;return e;};
  const bytes=n=>todaysignBytes(n);
  const date=n=>n?new Date(n).toLocaleString('en-US',{dateStyle:'medium',timeStyle:'short'}):'—';
  async function api(path='',method='GET',body){
    const data=await todaysignRequestJson(base+path,{method,headers:method==='GET'?{}:{'Content-Type':'application/json','X-todaysign-Req':'1'},...(body?{body:JSON.stringify(body)}:{})});
    if(!data.ok)throw new Error(data.error||'Failed to load data.');return data;
  }
  function render(){
    const shown=users.filter(u=>{
      const q=$('userSearch').value.trim().toLowerCase(),filter=$('userStatusFilter').value;
      return (u.name.toLowerCase().includes(q)||u.note.toLowerCase().includes(q))&&(filter==='all'?u.status!=='archived':u.status===filter);
    });
    $('userTotal').textContent=fa.format(users.filter(u=>!u.archivedAt).length);
    $('userActive').textContent=fa.format(users.filter(u=>['active','pending'].includes(u.status)).length);
    $('userLimited').textContent=fa.format(users.filter(u=>['expired','limited'].includes(u.status)).length);
    TodaysignControls.close();
    $('usersList').replaceChildren();
    for(const u of shown){
      const card=node('article','user-card');const head=node('div','user-card-head');const name=node('div','user-name');
      const identity=node('div','user-identity-meta');identity.append(node('span','user-status user-status-'+u.status,statuses[u.status]),node('small','',date(u.createdAt)));name.append(node('h3','',u.name),identity);
      const headActions=node('div','user-head-actions');
      head.append(name,headActions);card.append(head);
      if(u.note)card.append(node('p','user-note',u.note));
      const metrics=node('dl','user-metrics');
      for(const [label,value] of [['Usage / volume',bytes(u.usedBytes)+' / '+(u.limitGB?fa.format(u.limitGB)+' GiB':'Unlimited')],['Validity end',u.expiresAt?date(u.expiresAt):u.durationDays?'After first connection':'Unlimited']]){const m=node('div');m.append(node('dt','',label),node('dd','',value));metrics.append(m);}card.append(metrics);
      const progress=node('div','user-progress');progress.setAttribute('aria-label','Quota usage');const fill=node('span');fill.style.width=(u.limitBytes?Math.min(100,u.usedBytes/u.limitBytes*100):0)+'%';progress.append(fill);card.append(progress);
      const meta=node('div','user-card-meta'),protocols=node('div','user-protocols');u.protocols.forEach(p=>protocols.append(node('span','',p.toUpperCase())));meta.append(protocols,node('span','user-connections',fa.format(u.activeConnections)+' Open connections'));card.append(meta);
      const buttons=node('div','user-card-buttons');
      const button=(label,action)=>{const b=node('button','button secondary',label);b.type='button';b.addEventListener('click',action);return b;};
      buttons.append(button('Edit',()=>openEditor(u)),button('Copy subscription',()=>copyTextToClipboard(u.subscriptionUrl)),button('QR',()=>openQr(u.subscriptionUrl,u.name)));
      const link=node('a','button secondary','Subscription page ↗');link.href=u.subscriptionUrl;link.target='_blank';link.rel='noopener noreferrer';buttons.append(link);card.append(buttons);
      const actions=TodaysignControls.menu({label:'More actions',ariaLabel:'Actions '+u.name,className:'user-actions',
        options:()=>[['toggle',u.enabled?'Disable':'Enable'],['renew','Renew validity'],['reset','Reset usage'],['disconnect','Close current connections'],['rotate-link','Replace subscription link'],['rotate-credentials','Replace connection details'],[u.archivedAt?'restore':'archive',u.archivedAt?'Restore user':'Archive user'],['delete','Permanently delete user']].map(([value,label])=>({value,label,danger:value==='delete'})),
        onSelect:action=>openAction(u,action)});
      headActions.append(actions);$('usersList').append(card);
    }
    if(!shown.length)$('usersList').append(node('div','users-empty',users.length?'No user matched this filter.':'Create the first user; zero volume and time mean unlimited.'));
    $('usersResultCount').textContent=fa.format(shown.length)+' User';
  }
  async function load(preserveInteraction=false){
    if(busy)return;busy=true;
    try{const d=await api();users=d.items;if(!preserveInteraction||(!TodaysignControls.isOpen()&&!document.activeElement?.closest('.user-actions')))render();$('usersError').hidden=true;$('usersEngine').textContent=d.storageError?'Saving usage is failing; user connections are paused until fixed.':d.engine.message;$('usersEngine').dataset.status=d.storageError?'error':d.engine.status;}
    catch(e){$('usersError').textContent=e.message;$('usersError').hidden=false;}
    finally{busy=false;}
  }
  function openEditor(u=null){
    editing=u;$('userForm').reset();$('userFormError').hidden=true;$('userDialogTitle').textContent=u?'Edit '+u.name:'Create new user';
    for(const key of ['name','note','limitGB','durationDays','resetDays','startMode'])$('user_'+key).value=u?.[key]??({limitGB:0,durationDays:0,resetDays:0,startMode:'now'}[key]??'');
    TodaysignControls.sync($('user_startMode'));
    $('user_enabled').checked=u?.enabled??true;
    document.querySelectorAll('[name="userProtocol"]').forEach(e=>e.checked=u?u.protocols.includes(e.value):true);
    $('userCurrentExpiry').textContent=u?'Current validity: '+(u.expiresAt?date(u.expiresAt):u.durationDays?'Waiting for first connection':'Unlimited'):'';
    $('userDialog').showModal();$('user_name').focus();
  }
  $('userForm').addEventListener('submit',async e=>{
    e.preventDefault();const b=$('saveUser');if(b.disabled)return;b.disabled=true;const label=b.textContent;b.textContent='Processing…';$('userFormError').hidden=true;
    const input={name:$('user_name').value.trim(),note:$('user_note').value.trim(),enabled:$('user_enabled').checked,startMode:$('user_startMode').value,protocols:[...document.querySelectorAll('[name="userProtocol"]:checked')].map(e=>e.value)};
    for(const k of ['limitGB','durationDays','resetDays'])input[k]=Number($('user_'+k).value);
    if(editing)input.revision=editing.revision;
    try{await api(editing?'/'+editing.id:'',editing?'PATCH':'POST',input);$('userDialog').close();showToast(editing?'User updated.':'User created.');await load();}
    catch(err){$('userFormError').textContent=err.message;$('userFormError').hidden=false;}
    finally{b.disabled=false;b.textContent=label;}
  });
  function openAction(u,action){
    const messages={toggle:u.enabled?'This user connections will be closed and no new connection is accepted until re-enabled.':'The user is re-enabled; previous volume and time are kept.',renew:'The entered days are added to the remaining validity. Zero means unlimited time.',reset:'Quota usage becomes zero; total historical usage is kept.',disconnect:'Open connections will be closed. An active user can reconnect.', 'rotate-link':'The previous subscription link is invalidated. Already fetched configs remain valid.', 'rotate-credentials':'Previous configs are invalidated and open connections closed; the user must update the subscription in the app.',archive:'The user link and connection are disabled. Data can be restored from the archive.',restore:'The user returns from the archive; previous volume and validity are kept.'};
    messages.delete='User «'+u.name+'» and their usage history will be permanently deleted. Their subscription link and all configs will be invalidated and open connections closed. This cannot be undone; use Archive to keep the data.';
    currentAction={u,action};$('userActionTitle').textContent=action==='delete'?'Permanently delete user':u.name;$('userActionDescription').textContent=messages[action];$('userRenewField').hidden=action!=='renew';$('userRenewDays').disabled=action!=='renew';$('userRenewDays').value=30;$('userActionError').hidden=true;
    $('confirmUserAction').textContent=action==='delete'?'Permanent delete':'Apply change';$('confirmUserAction').classList.toggle('danger',action==='delete');$('confirmUserAction').classList.toggle('primary',action!=='delete');
    $('userActionDialog').showModal();
  }
  $('userActionForm').addEventListener('submit',async e=>{
    e.preventDefault();if(!currentAction)return;const b=$('confirmUserAction');if(b.disabled)return;b.disabled=true;const {u,action}=currentAction;
    try{await api('/'+u.id+(['toggle','delete'].includes(action)?'':'/actions'),action==='delete'?'DELETE':action==='toggle'?'PATCH':'POST',action==='delete'?{revision:u.revision}:action==='toggle'?{enabled:!u.enabled,revision:u.revision}:{action,revision:u.revision,...(action==='renew'?{days:Number($('userRenewDays').value)}:{})});$('userActionDialog').close();showToast(action==='delete'?'User deleted.':'Changes applied.');await load();}
    catch(err){$('userActionError').textContent=err.message;$('userActionError').hidden=false;}
    finally{b.disabled=false;}
  });
  $('createUser').addEventListener('click',()=>openEditor());$('userSearch').addEventListener('input',render);$('userStatusFilter').addEventListener('change',render);
  document.querySelectorAll('[data-close-user-dialog]').forEach(b=>b.addEventListener('click',()=>$(b.dataset.closeUserDialog).close()));
  $('backupUsers').href=base+'/backup';
  let importBackup=null,importPreview=null,importBusy=false;
  const clearImport=()=>{importBackup=null;importPreview=null;$('userImportPreview').hidden=true;$('confirmUserImport').disabled=true;$('userImportError').hidden=true;};
  const importError=e=>{$('userImportError').textContent=e.message;$('userImportError').hidden=false;};
  function importState(busy){importBusy=busy;$('userBackupFile').disabled=busy;$('previewUserImport').disabled=busy;$('confirmUserImport').disabled=busy||!importPreview?.added;$('userImportDialog').querySelectorAll('[data-close-user-dialog]').forEach(b=>b.disabled=busy);}
  $('restoreUsers').addEventListener('click',()=>{clearImport();$('userImportForm').reset();$('userImportDialog').showModal();});
  $('userBackupFile').addEventListener('change',clearImport);
  $('previewUserImport').addEventListener('click',async()=>{
    if(importBusy)return;clearImport();importState(true);
    try{
      const file=$('userBackupFile').files[0];if(!file)throw new Error('Choose the backup file.');
      if(file.size>16*1024*1024)throw new Error('File size is more than 16 MB.');
      try{importBackup=JSON.parse(await file.text());}catch(_){throw new Error('File JSON is not valid.');}
      importPreview=await api('/import/preview','POST',{backup:importBackup});
      $('userImportSummary').textContent=fa.format(importPreview.added)+' New account · '+fa.format(importPreview.skipped)+' duplicate (keep current data) · '+fa.format(importPreview.renamed)+' Distinct name';
      $('userImportRows').replaceChildren();
      for(const row of importPreview.rows.slice(0,100))$('userImportRows').append(node('li','',row.name+' — '+(row.action==='skip'?'Skip: '+row.reason:row.action==='rename'?'Add by name '+row.newName:'Add')));
      if(importPreview.rows.length>100)$('userImportRows').append(node('li','', 'Showing first 100 rows of '+fa.format(importPreview.total)+' rows; the summary includes all accounts.'));
      $('userImportPreview').hidden=false;
    }catch(e){importPreview=null;importError(e);}finally{importState(false);}
  });
  $('userImportForm').addEventListener('submit',async e=>{
    e.preventDefault();if(importBusy||!importPreview?.added)return;importState(true);$('userImportError').hidden=true;
    try{const result=await api('/import','POST',{backup:importBackup,fingerprint:importPreview.fingerprint});$('userImportDialog').close();showToast(fa.format(result.added)+' User restored; previous user data was kept.');clearImport();await load();}
    catch(error){importPreview=null;importError(error);}finally{importState(false);}
  });
  $('userImportDialog').addEventListener('cancel',e=>{if(importBusy)e.preventDefault();});
  $('userImportDialog').addEventListener('close',()=>{if(!importBusy)clearImport();});
  const active=()=>navigator.onLine!==false&&$('viewUsers').classList.contains('active')&&document.visibilityState==='visible';
  window.addEventListener('online',()=>{if(active())load();});
  window.addEventListener('hashchange',()=>{if(active())load();});window.addEventListener('todaysign-refresh',()=>{if(active())load();});
  setInterval(()=>{if(active()&&!$('userDialog').open&&!$('userActionDialog').open&&!$('userImportDialog').open&&!TodaysignControls.isOpen()&&!document.activeElement?.closest('.am-dropdown'))load(true);},5000);
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>{if(active())load();});else if(active())load();
})();
