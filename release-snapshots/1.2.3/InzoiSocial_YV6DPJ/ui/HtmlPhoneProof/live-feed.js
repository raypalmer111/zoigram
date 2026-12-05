/* Development-only real feed. Only the html_phone cfg mailbox is callable.
   Authentication and every social/game action remain in the Lua controller. */
(function () {
  'use strict';
  var MOD = 'InzoiSocial_YV6DPJ', SECTION = 'html_phone';
  var root = document.getElementById('app'), content = document.getElementById('content');
  var status = document.getElementById('proof-status'), navigation = document.getElementById('navigation');
  var menus = document.getElementById('menus');
  if (!menus) { menus = document.createElement('div'); menus.id = 'menus'; root.appendChild(menus); }
  var ready = false, visible = false, disposed = false, current = null, host = '', sequence = 0;
  var windowBlurred = false, focusRevision = 0, suspendedFrame = null, needsInputRelease = false;
  var pageId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  var leaseTimer = null, leaseDuration = 6000;
  var queue = [], inflight = null, writing = false, pollTimer = null, epoch = 0, handoff = false, senderReady = false;
  var statusBusy = false, statusDirty = false, lastStatus = '';
  var loads = [], mediaSeen = {}, downTarget = null, downPoint = null, synthGuard = null, synthTimer = null;
  var draftPreview = null;
  var pointerState = null, pointerTimer = null;
  var captionBuffer = null, captionTimer = null;
  var formBuffers = {}, formOrder = [], formTimer = null;
  var composition = null, compositionTimer = null, deferredState = null;
  var debug = window.ZoigramLiveFeedStatus = { ready: false, visible: false, frameId: '', lastAction: '', lastAck: '', lastError: '', sent: 0, acks: 0, renders: 0 };
  var paths = {
    back: 'm14 5-7 7 7 7', home: 'm3 10 9-7 9 7v11h-6v-7H9v7H3Z', search: 'M20 20l-5-5M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0',
    camera: 'M3 7h4l2-3h6l2 3h4v13H3ZM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0', grid: 'M3 3h18v18H3ZM9 3v18M15 3v18M3 9h18M3 15h18', compose: 'M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4ZM12 8v8M8 12h8', plus: 'M12 3v18M3 12h18', user: 'M20 21v-2a7 7 0 0 0-14 0v2M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
    heart: 'M20.8 4.6c-2-2.1-5.4-2.1-7.5 0L12 5.9l-1.3-1.3a5.3 5.3 0 0 0-7.5 7.5L12 21l8.8-8.9a5.3 5.3 0 0 0 0-7.5Z',
    mail: 'M3 5h18v14H3ZM3 5l9 8 9-8', comment: 'M21 11.5a8.5 8.5 0 0 1-12.8 7.3L3 21l2.2-5.2A8.5 8.5 0 1 1 21 11.5Z',
    bookmark: 'M5 3h14v18l-7-5-7 5Z', more: 'M4 12h.01M12 12h.01M20 12h.01', pin: 'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0ZM14 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
    send: 'm22 2-7 20-4-9-9-4 20-7ZM22 2 11 13', flag: 'M5 21V3M5 3c5-4 9 4 15 0v10c-6 4-10-4-15 0', trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7', chevronRight: 'm9 5 7 7-7 7', check: 'm4 12 5 5L20 6',
    edit: 'm15 4 5 5M4 20l5-1L21 7a2 2 0 0 0-5-5L4 14Z', image: 'M3 3h18v18H3ZM3 16l6-6 4 4 3-3 5 5M16 7h.01', block: 'M5 5l14 14M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0', close:'m6 6 12 12M6 18 18 6'
  };
  var nativeActions = {};
  function routeRenderer(route) { route = route || current && current.state.route; var modules = [window.ZoigramPhoneRoutes,window.ZoigramSocialRoutes,window.ZoigramLibraryRoutes,window.ZoigramExtraRoutes]; for (var i=0;i<modules.length;i++) if (modules[i] && modules[i].supported(route)) return modules[i]; return null; }
  function supportedRoute(route) { return route === 'feed' || !!routeRenderer(route); }
  function el(tag, cls, value) { var node = document.createElement(tag); if (cls) node.className = cls; if (value !== undefined) node.textContent = String(value); return node; }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function icon(name) {
    var node = el('span'); node.setAttribute('data-icon', name);
    // The only HTML fragment is a static local SVG path, never profile content.
    node.innerHTML = name === 'more' ? '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="4" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="20" cy="12" r="1.7" fill="currentColor" stroke="none"/></svg>' : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + (paths[name] || paths.more) + '"/></svg>';
    return node;
  }
  function button(action, label, symbol, id, value, cls) {
    var node = el('button', cls || 'icon'); node.type = 'button'; node.setAttribute('data-action', action);
    if (id !== undefined) node.setAttribute('data-id', String(id));
    if (value !== undefined) node.setAttribute('data-value', String(value));
    if (label) node.setAttribute('aria-label', label); if (symbol) node.appendChild(icon(symbol));
    return node;
  }
  function captionButton(action, label, id, cls) { var node = button(action, label, null, id, undefined, cls || 'plain'); node.textContent = label; return node; }
  function initial(name) { name = String(name || 'Z'); var code = name.charCodeAt(0); return name.substr(0, code >= 0xD800 && code <= 0xDBFF ? 2 : 1); }
  function encode(value) { var bytes = unescape(encodeURIComponent(JSON.stringify(value))), out = []; for (var i = 0; i < bytes.length; i++) out.push(('0' + bytes.charCodeAt(i).toString(16)).slice(-2)); return out.join(''); }
  function decode(value, max) {
    if (typeof value !== 'string' || !value.length || value.length > max * 2 || value.length % 2 || /[^a-f0-9]/i.test(value)) return null;
    try { return JSON.parse(decodeURIComponent(escape(value.replace(/../g, function (pair) { return String.fromCharCode(parseInt(pair, 16)); })))); } catch (error) { return null; }
  }
  function cfg(key, value) {
    var args = { mod_id: MOD, section: SECTION, key: key }, command = 'uimod.cfg_load';
    if (value !== undefined) { command = 'uimod.cfg_save'; args.value = encode(value); }
    function missingKey(error) {
      return value === undefined && error && error.message === 'Key not found: [' + SECTION + '] ' + key;
    }
    return window.inzoi.cli.execute(command, args).then(function (result) {
      if (result && result.success === false && missingKey(result)) return null;
      if (result === false || (result && result.success === false)) throw Error('mailbox_failed');
      var data = result && result.data !== undefined ? result.data : result;
      if (typeof data === 'string') { try { data = JSON.parse(data); } catch (error) { data = null; } }
      if (value !== undefined) return true;
      var decoded = decode(data && data.value, key === 'state' ? 524288 : key === 'action' ? 16384 : key === 'motion' ? 8192 : 1024);
      if (data && data.value && decoded === null) throw Error('mailbox_payload_invalid');
      return decoded;
    }, function (error) { if (missingKey(error)) return null; throw error; });
  }
  function reportStatus() {
    if (!ready || disposed) return;
    if (statusBusy) { statusDirty = true; return; }
    var value = { version: 1, pageId: pageId, hostInstance: host, ready: debug.ready, visible: debug.visible, frameId: debug.frameId, lastAction: debug.lastAction, ack: debug.lastAck, pollError: debug.lastError, sent: debug.sent, acks: debug.acks, renders: debug.renders };
    var serialized = JSON.stringify(value); if (serialized === lastStatus) return;
    statusBusy = true; statusDirty = false;
    cfg('status', value).then(function () { lastStatus = serialized; statusBusy = false; if (statusDirty) reportStatus(); }, function () { statusBusy = false; });
  }
  var firstOpenChecked = false;
  function revealFirstOpen() {
    if (firstOpenChecked) return;
    firstOpenChecked = true;
    try {
      var storage = window.localStorage;
      if (storage && storage.getItem('zoigram.firstOpenSeen') === '1') return;
      if (storage) storage.setItem('zoigram.firstOpenSeen', '1');
    } catch (unavailableStorage) { /* Cohtml can disable origin storage. */ }
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    root.setAttribute('data-first-open', 'true');
    setTimeout(function () { root.setAttribute('data-first-open', 'false'); }, 720);
  }
  function setHover(over) {
    try { window.inzoi.view.hover(over); return true; } catch (unavailableHover) {}
    // Older SDKs expose the hover request directly through Cohtml.
    try { window.engine.call('_uimod_request', JSON.stringify({type:'view', action:'hover', over:over, promiseId:0})); return true; } catch (unavailableEngine) { return false; }
  }
  function releaseInput() {
    var rectCleared = false;
    try {
      window.inzoi.view.setContentRect(0, 0, 0, 0);
      rectCleared = true;
    } catch (unavailableRect) {}
    var hoverCleared = setHover(false);
    needsInputRelease = !rectCleared || !hoverCleared;
  }
  function setVisible(show) {
    if (show && (windowBlurred || disposed)) return;
    visible = show; debug.visible = show; root.style.display = show ? 'flex' : 'none'; root.style.pointerEvents = show ? 'auto' : 'none'; root.setAttribute('aria-hidden', show ? 'false' : 'true');
    if (show) revealFirstOpen();
    else root.setAttribute('data-first-open', 'false');
    if (!ready) return;
    if (!show) releaseInput();
    else {
      var rect = root.getBoundingClientRect();
      window.inzoi.view.setContentRect(rect.left, rect.top, rect.width, rect.height);
      needsInputRelease = false;
    }
    reportStatus();
  }
  function clearLoads() { epoch++; for (var i = 0; i < loads.length; i++) { loads[i].onload = null; loads[i].onerror = null; } loads = []; mediaSeen = {}; draftPreview = null; }
  function hideClosed() {
    clearTimeout(leaseTimer);
    suspendedFrame = null;
    try { readCaption(); readForm(); }
    finally {
      resetComposition(); resetPointer(); clearLoads(); clearTimeout(captionTimer); clearTimeout(formTimer);
      queue = []; inflight = null; current = null; handoff = false;
      setVisible(false);
    }
  }
  function suspendInput() {
    if (!current) {
      if (needsInputRelease) releaseInput();
      return;
    }
    var previous = current;
    hideClosed();
    // Keep the editor and scroll context but discard unsent clicks. Recheck the
    // action mailbox before sending again, including a write still awaiting ACK.
    suspendedFrame = previous;
    senderReady = false;
  }
  function leaseRemaining(lease, envelope) {
    if (!lease || lease.version !== 1 || lease.pageId !== pageId || lease.hostInstance !== envelope.hostInstance ||
        typeof lease.at !== 'number' || !isFinite(lease.at) || lease.at % 1 !== 0) return 0;
    var remaining = lease.at * 1000 + leaseDuration - Date.now();
    return remaining > 0 && remaining <= leaseDuration ? remaining : 0;
  }
  function actionNode(node) { while (node && node !== root && !(node.getAttribute && node.getAttribute('data-action'))) node = node.parentNode; return node && node !== root ? node : null; }
  function actionIdentity(node) { return node ? [node.getAttribute('data-action'), node.getAttribute('data-id'), node.getAttribute('data-value')].join('\n') : ''; }
  function resetPointer() { clearTimeout(pointerTimer); pointerTimer = null; downTarget = null; downPoint = null; pointerState = null; }
  function releasePointer() { var pending = pointerState; resetPointer(); if (pending) consumeState(pending); }
  function validUrl(url) { return typeof url === 'string' && url.length <= 8192 && /^https?:\/\/[a-z0-9.-]+(?::[0-9]+)?\/api\/(?:media|avatars|story-media)\/[a-z0-9_-]+\?[a-z0-9._~%=&-]+$/i.test(url); }
  function captionField() { return content.querySelectorAll('textarea')[0] || null; }
  function draftKey(envelope) { return envelope && envelope.state.route === 'create' && envelope.state.draft ? envelope.hostInstance + ':' + envelope.state.me.id + ':' + envelope.state.draft.id : ''; }
  function readCaption() {
    if (!current || current.state.route !== 'create' || !current.state.draft || current.state.draft.pending) return;
    var field = captionField(), key = draftKey(current);
    if (field && (!captionBuffer || captionBuffer.key !== key || captionBuffer.value !== field.value)) captionBuffer = {key:key, value:field.value || '', dirty:true};
    return captionBuffer && captionBuffer.key === key ? captionBuffer.value : current.state.draft.caption || '';
  }
  function formKey(envelope) { return envelope && envelope.state.form ? envelope.hostInstance + ':' + (envelope.state.me ? envelope.state.me.id : 'guest') + ':' + envelope.state.form.id : ''; }
  function editorKey(envelope) { return envelope ? envelope.state.route + ':' + (formKey(envelope) || draftKey(envelope)) : ''; }
  function resetComposition() { clearTimeout(compositionTimer); compositionTimer = null; composition = null; deferredState = null; }
  function beginComposition(node, explicit) {
    if (!current || current.state.menu || !node || !node.getAttribute || !content.contains(node) || !(node.getAttribute('data-form-field') || node.getAttribute('data-input') === 'caption')) return;
    if (!composition || composition.node !== node) composition = {node:node,key:editorKey(current),explicit:!!explicit};
    else if (explicit) composition.explicit = true;
    clearTimeout(compositionTimer); clearTimeout(formTimer); clearTimeout(captionTimer);
  }
  function finishComposition(node) {
    if (!composition || composition.node !== node) return;
    clearTimeout(compositionTimer);
    // Chromium may deliver the final input after compositionend. Keep the same
    // DOM editor until that event has committed the complete candidate.
    compositionTimer = setTimeout(function () {
      if (!composition || composition.node !== node) return;
      readForm(); readCaption();
      var pending = deferredState; resetComposition();
      if (pending) consumeState(pending);
      captureInput(pending ? (current.state.route === 'create' ? captionField() : formFields()[0]) : node);
      flush();
    }, 0);
  }
  function formFields() { return content.querySelectorAll('[data-form-field]'); }
  function formBuffer(envelope) {
    var key = formKey(envelope); if (!key) return null;
    if (!formBuffers[key]) {formBuffers[key]={key:key,values:{},dirty:{}};formOrder.push(key);while(formOrder.length>8)delete formBuffers[formOrder.shift()];}
    return formBuffers[key];
  }
  function readForm() {
    if (!current || current.state.menu || !current.state.form) return null;
    var form=current.state.form, buffer=formBuffer(current), nodes=formFields(), values={};
    for (var i=0;i<nodes.length;i++) {
      var node=nodes[i], field=node.getAttribute('data-form-field');
      if (!form.limits || typeof form.limits[field]!=='number' || node.getAttribute('data-form-id')!==form.id) continue;
      var value=typeof node.value==='string'?node.value:'';
      if (buffer.values[field]!==value) {buffer.values[field]=value;buffer.dirty[field]=value!==(form.values[field]||'');}
      values[field]=value;
    }
    return values;
  }
  function restoreForm(envelope,focus) {
    var form=envelope.state.form, buffer=formBuffer(envelope); if(!form||!buffer)return;
    var nodes=formFields();
    for(var i=0;i<nodes.length;i++) {
      var node=nodes[i],field=node.getAttribute('data-form-field'),value=form.values[field]||'';
      if(typeof form.limits[field]!=='number')continue;
      if(composition&&composition.node===node)continue;
      if(buffer.values[field]===value)buffer.dirty[field]=false;
      if(buffer.dirty[field])node.value=buffer.values[field];else{node.value=value;buffer.values[field]=value;}
      if(focus&&focus.key===buffer.key&&focus.field===field&&node.focus){node.focus();if(node.setSelectionRange&&typeof focus.start==='number')node.setSelectionRange(focus.start,focus.end);}
    }
    if(form.autosave&&buffer.dirty[form.autosave]){clearTimeout(formTimer);formTimer=setTimeout(queueForm,350);}
  }
  function queueForm() {
    if(composition||!current||!visible||!current.state.form||!current.state.form.autosave)return;
    var values=readForm(),form=current.state.form,buffer=formBuffer(current);if(!values||!validFormValues(values,form)||!buffer.dirty[form.autosave])return;
    enqueue('formInput',{},false);
  }
  function validFormValues(values,form){
    return Object.keys(values).every(function(field){
      var value=values[field],points=value.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[^\uD800-\uDFFF]/g)||[];
      return points.join('')===value&&typeof form.limits[field]==='number'&&points.length<=form.limits[field];
    });
  }
  function draftPreviewReady() {
    return !!(current && current.state.route === 'create' && draftPreview && !draftPreview.rendering && draftPreview.key === draftKey(current) && draftPreview.total > 0 && draftPreview.started === draftPreview.total && draftPreview.loaded === draftPreview.total && !draftPreview.failed);
  }
  function syncDraftPreview() {
    if (!current || current.state.route !== 'create' || !current.state.draft) return;
    var state = current.state, publish = content.querySelectorAll('[data-action="publish"]')[0], error = content.querySelectorAll('[data-role="draft-preview-error"]')[0];
    if (publish) {
      publish.disabled = !!state.busy || !!state.menu || !(state.draft.actions && state.draft.actions.publish) || !draftPreviewReady();
      publish.setAttribute('data-route-disabled', publish.disabled ? 'true' : 'false');
    }
    if (error) {
      var failed = !!(draftPreview && (draftPreview.failed || draftPreview.started < draftPreview.total));
      error.textContent = failed ? (state.labels && state.labels.missingPhoto || 'Photo unavailable. Retake it or remove it from the draft.') : '';
      error.hidden = !failed; error.style.display = failed ? 'block' : 'none';
    }
  }
  function localPhoto(node, url) {
    if (!draftPreview || typeof url !== 'string' || !/^uploads\/draft_[1-5]\.png\?v=post_[0-9]+_[0-9]+_[0-9]+\.png$/.test(url)) return false;
    var image, generation = epoch, preview = draftPreview, settled = false;
    try { image = new Image(); } catch (error) { preview.failed = true; syncDraftPreview(); return false; }
    preview.started++; loads.push(image);
    image.onload = function () {
      if (settled) return; settled = true; image.onload = image.onerror = null;
      if (generation !== epoch || draftPreview !== preview || !current) return;
      preview.loaded++; node.style.backgroundImage = 'url("' + url + '")'; node.textContent = ''; syncDraftPreview(); flush();
    };
    image.onerror = function () {
      if (settled) return; settled = true; image.onload = image.onerror = null;
      if (generation !== epoch || draftPreview !== preview || !current) return;
      preview.failed = true; node.style.backgroundImage = '';
      node.textContent = node.className.indexOf('route-draft-preview') !== -1 ? (current.state.labels && current.state.labels.missingPhoto || 'Photo unavailable. Retake it or remove it from the draft.') : url.match(/draft_([1-5])/)[1];
      syncDraftPreview(); flush();
    };
    try { image.src = url; } catch (error) { image.onerror(); }
    return true;
  }
  function avatarDerivativeUrl(url, small) {
    if (!validUrl(url) || !/^https?:\/\/[a-z0-9.-]+(?::[0-9]+)?\/api\/avatars\//i.test(url)) return url;
    // Keep signed grant bytes untouched. Cohtml need not provide URLSearchParams.
    var queryAt = url.indexOf('?'), parts = url.slice(queryAt + 1).split('&'), query = [], size = small ? '64' : '128', replaced = false;
    for (var i = 0; i < parts.length; i++) {
      if (/^size(?:=|$)/.test(parts[i])) { if (!replaced) query.push('size=' + size); replaced = true; }
      else query.push(parts[i]);
    }
    if (!replaced) query.push('size=' + size);
    var derivative = url.slice(0, queryAt + 1) + query.join('&');
    return derivative.length <= 8192 ? derivative : url;
  }
  function enqueue(action, extra, media) {
    if (!current || (!visible && !media) || current.state.busy && !media) return;
    if (action === 'publish' && !draftPreviewReady()) return;
    if (composition && !media) return;
    if (!media && current.state.menu && !menuActionAllowed(action, extra.id)) return;
    var message = { version: 1, hostInstance: host, frameId: current.frameId, action: action };
    if (extra.id !== undefined) message.id = String(extra.id); if (extra.value !== undefined) message.value = extra.value; if (extra.key !== undefined) message.key = extra.key;
    if (action === 'draftPhoto' || action === 'albumPhoto' || action === 'nextStory') message.value = Number(message.value);
    if (!media && action !== 'draftCaption' && current.state.route === 'create' && current.state.draft && !current.state.draft.pending) {
      var caption = readCaption();
      if (typeof caption === 'string') message.caption = caption;
    }
    if (!media && !current.state.menu && current.state.form) {
      var inputs=readForm();
      if(inputs&&Object.keys(inputs).length){
        var validInputs=validFormValues(inputs,current.state.form);
        if(!validInputs&&/^(formInput|sendMessage|runSearch|searchKind|reply|sendReport|saveProfile|saveCaption|createCollection|renameCollection|connect)$/.test(action))return;
        if(validInputs){message.inputs=inputs;message.formId=current.state.form.id;}
      }
    }
    var item = { message: message, media: media, native: !!nativeActions[action], draftKey:draftKey(current),formKey:formKey(current) };
    if (media) {
      var dedupe = message.frameId + ':' + message.key + ':' + action;
      if (mediaSeen[dedupe] || queue.length >= 256) return; mediaSeen[dedupe] = true; queue.push(item);
    } else {
      // User clicks take the next slot ahead of image acknowledgements.
      queue = queue.filter(function (pending) {return pending.message.action !== 'draftCaption' && pending.message.action !== 'formInput';});
      if (queue.some(function (pending) { return !pending.media; })) return;
      queue.unshift(item);
    }
    flush();
  }
  function queueCaption() {
    if (composition || !current || !visible || current.state.route !== 'create' || !current.state.draft || current.state.draft.pending) return;
    var value = readCaption();
    if (typeof value !== 'string' || value === current.state.draft.caption && !(captionBuffer && captionBuffer.dirty)) return;
    enqueue('draftCaption', {id:current.state.draft.id, value:value}, false);
  }
  function flush() {
    if (!ready || !senderReady || disposed || !current || inflight || writing) return;
    while (queue.length) {
      var next = queue[0];
      if (next.message.action === 'publish' && draftPreview && draftPreview.rendering) return;
      if (next.message.hostInstance !== host || next.message.frameId !== current.frameId || next.message.action === 'publish' && (!draftPreview || draftPreview.failed || draftPreview.started < draftPreview.total)) {queue.shift();continue;}
      if (next.message.action === 'publish' && !draftPreviewReady()) return;
      break;
    }
    if (!queue.length) return;
    if (composition && !queue[0].media) return;
    var item = queue.shift(); item.message.seq = ++sequence; inflight = item; writing = true;
    debug.lastAction = item.message.action; debug.sent++; reportStatus();
    cfg('action', item.message).then(function () {
      writing = false;
      if (inflight === item && item.native) { handoff = true; setVisible(false); }
      if (inflight !== item) flush();
    }, function () {
      writing = false; debug.lastError = 'action_write_failed'; reportStatus();
      // An uncertain write is retried with the exact same seq, never toggled twice.
      if (inflight === item) item.retry = true; else flush();
    });
  }
  function consumeAck(ack) {
    if (inflight && sequenceRecord(ack, host) && ack.seq > inflight.message.seq) {
      // A newer sender already advanced the one-slot mailbox. The result of
      // our older action is unknown: discard it, never replay a mutation.
      sequence = Math.max(sequence, ack.seq); inflight = null; queue = [];
      debug.lastAck = 'superseded'; reportStatus(); return;
    }
    if (!inflight || !ack || ack.version !== 1 || ack.hostInstance !== host || ack.frameId !== inflight.message.frameId || ack.seq !== inflight.message.seq) return;
    var native = inflight.native, completed = inflight.message, completedKey = inflight.draftKey, completedForm = inflight.formKey; inflight = null; debug.lastAck = /^(accepted|rejected|stale|busy|invalid|closed|error)$/.test(ack.status) ? ack.status : 'invalid'; debug.acks++; reportStatus();
    if (ack.status === 'accepted' && completed.action === 'draftCaption' && captionBuffer && captionBuffer.key === completedKey && captionBuffer.value === completed.value) captionBuffer.dirty = false;
    var fb=formBuffers[completedForm];
    if(ack.status==='accepted'&&fb&&completed.inputs){
      Object.keys(completed.inputs).forEach(function(field){if(fb.values[field]===completed.inputs[field])fb.dirty[field]=false;});
      // A short request can finish between polls. Reconcile a successful clear
      // even when the new state was rendered before its action acknowledgment.
      if(current&&formKey(current)===completedForm&&current.frameId!==completed.frameId){
        restoreForm(current);var renderer=routeRenderer();if(renderer&&renderer.update)renderer.update(current.state,routeApi(current.state));renderMenus(current.state);
      }
    }
    if (native && ack.status !== 'accepted' && current) { handoff = false; setVisible(true); }
    flush();
  }
  function loadMedia(node, url, key, fallback, loading) {
    if (!validUrl(url)) { if (fallback) node.textContent = fallback; return; }
    if (loading) node.textContent = loading;
    var image = new Image(), generation = epoch, frame = current.frameId, imageHost = host;
    loads.push(image);
    function done(ok) {
      image.onload = image.onerror = null;
      var index = loads.indexOf(image); if (index >= 0) loads.splice(index, 1);
      if (!current || generation !== epoch || current.frameId !== frame || imageHost !== host) return;
      if (ok) { node.style.backgroundImage = 'url("' + url + '")'; node.textContent = ''; }
      else if (fallback) node.textContent = fallback;
      if (key) enqueue(ok ? 'mediaLoaded' : 'mediaFailed', { key: key }, true);
    }
    image.onload = function () { done(true); }; image.onerror = function () { done(false); }; image.src = url;
  }
  var presenceLabels = {
    en: ['Online', 'Last seen', 'Show my activity status'],
    ru: ['В сети', 'Последняя активность', 'Показывать мой сетевой статус'],
    fr: ['En ligne', 'Dernière activité', 'Afficher mon statut en ligne'],
    de: ['Online', 'Zuletzt aktiv', 'Meinen Aktivitätsstatus anzeigen'],
    ko: ['온라인', '마지막 활동', '내 활동 상태 표시'],
    zh: ['在线', '上次在线', '显示我的在线状态']
  };
  function presenceWords(state) { return presenceLabels[state.language] || presenceLabels.en; }
  function presenceText(profile, state) {
    var p = profile && profile.presence;
    if (!p) return '';
    var words = presenceWords(state);
    if (p.online === true) return words[0];
    return typeof p.lastSeenAt === 'number' && p.lastSeenAt > 0 ? words[1] + ' · ' + age(p.lastSeenAt, state) : '';
  }
  function avatar(profile, small) {
    profile = profile || {}; var node = el('span', 'avatar' + (small ? ' small-avatar' : '') + (profile.creator ? ' creator' : ''), initial(profile.displayName));
    if (profile.presence && profile.presence.online === true) node.setAttribute('data-online', 'true');
    loadMedia(node, avatarDerivativeUrl(profile.avatarUrl, small), profile.mediaKey, initial(profile.displayName)); return node;
  }
  function authorName(parent, profile) {
    parent.appendChild(el('span', '', profile.displayName || profile.username || ''));
    if (profile.creator) { var badge = el('img', 'creator-badge'); badge.src = 'assets/creator.svg'; badge.alt = 'Creator'; parent.appendChild(badge); }
    else if (profile.verified) parent.appendChild(el('span', 'live-verified', '✓'));
  }
  function age(value, state) {
    var minutes = Math.max(0, Math.floor(((Number(state.serverTime) || Date.now()) - Number(value)) / 60000));
    var formats = { en: ['Just now', 'm ago', 'h ago', 'd ago'], ru: ['Только что', ' мин. назад', ' ч. назад', ' дн. назад'], fr: ['À l’instant', ' min', ' h', ' j'], de: ['Gerade eben', ' Min.', ' Std.', ' T.'], ko: ['방금 전', '분 전', '시간 전', '일 전'], zh: ['刚刚', '分钟前', '小时前', '天前'] };
    var language = state.language || 'en', f = formats[language] || formats.en;
    if (!isFinite(minutes) || minutes < 1) return f[0];
    var text = minutes < 60 ? minutes + f[1] : minutes < 1440 ? Math.floor(minutes / 60) + f[2] : Math.floor(minutes / 1440) + f[3];
    return (language === 'fr' ? 'il y a ' : language === 'de' ? 'vor ' : '') + text;
  }
  function renderStories(state, labels) {
    if (!state.features || !state.features.stories) return;
    var rail = el('div', 'stories'); rail.id = 'stories'; rail.setAttribute('aria-label', 'Stories');
    function pick(profile, storyId, own) {
      var node = button(own ? 'storyCreate' : 'story', own ? labels.yourStory : profile.displayName, null, storyId, undefined, 'story-pick');
      var ring = el('span', 'story-ring' + (own ? ' mine' : '') + (profile.creator ? ' creator-ring' : ''));
      if (!own && profile.presence && profile.presence.online === true) ring.setAttribute('data-online', 'true');
      ring.appendChild(avatar(profile)); if (own) ring.appendChild(el('span', 'story-plus', '+')); node.appendChild(ring); node.appendChild(el('span', '', own ? labels.yourStory : profile.displayName)); rail.appendChild(node);
    }
    pick(state.me || {}, undefined, true); (state.stories || []).forEach(function (story) { pick(story.author, story.id, false); });
    var all = button('stories', labels.stories || 'All stories', null, undefined, undefined, 'story-pick');
    var mark = el('span', 'live-stories-mark'); mark.appendChild(icon('more')); all.appendChild(mark); all.appendChild(el('span', '', labels.stories || 'All stories')); rail.appendChild(all);
    rail.addEventListener('wheel', function (event) {
      if (!visible || event.ctrlKey || event.metaKey || rail.scrollWidth <= rail.clientWidth) return;
      var delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (event.deltaMode === 1) delta *= 24; else if (event.deltaMode === 2) delta *= rail.clientWidth;
      rail.scrollLeft += delta; event.preventDefault(); event.stopPropagation();
    }, { passive: false }); content.appendChild(rail);
  }
  function renderAnnouncements(state) {
    (state.announcements || []).forEach(function (item) {
      var card=el('section','live-announcement'), head=el('div','live-announcement-head');
      head.appendChild(el('strong','',item.title));
      if(item.actions&&item.actions.dismissAnnouncement)head.appendChild(button('dismissAnnouncement',state.labels.dismissAnnouncement||'Dismiss','close',item.id));
      card.appendChild(head);card.appendChild(el('p','',item.body));
      if(item.actions&&item.actions.openAnnouncement)card.appendChild(captionButton('openAnnouncement',state.labels.readAnnouncement||'Read more',item.id,'live-announcement-open'));
      content.appendChild(card);
    });
  }
  function listWindowNotice(state) {
    if (!state.listWindowed) return '';
    var messages = {en:'Showing the most recently loaded items.',ru:'Показаны последние загруженные элементы.',fr:'Les éléments chargés en dernier sont affichés.',de:'Die zuletzt geladenen Einträge werden angezeigt.',ko:'가장 최근에 불러온 항목이 표시됩니다.',zh:'正在显示最近加载的内容。'};
    return state.labels.listWindowed || messages[state.language] || messages.en;
  }
  function renderPost(post, state, parent) {
    var labels = state.labels || {};
    var article = el('article', 'post'), head = el('div', 'post-head'), byline = el('div', 'byline'), profile = button('profile', post.author.displayName, null, post.author.id, undefined, 'plain');
    head.appendChild(avatar(post.author, true)); authorName(profile, post.author); byline.appendChild(profile);
    if (post.location) byline.appendChild(captionButton('locationFeed', post.location.name, post.id, 'place'));
    else byline.appendChild(el('span', 'place', '@' + post.author.username));
    var activity = presenceText(post.author, state);
    if (activity) byline.appendChild(el('span', 'presence-caption', activity));
    head.appendChild(byline); head.appendChild(button('postMenu', labels.postMenu || 'Post options', 'more', post.id)); article.appendChild(head);
    var photo = button('post', post.caption || post.author.displayName, null, post.id, undefined, 'post-photo live-photo-pending');
    photo.style.height = Math.round(Number(state.rect.width) / 1.21) + 'px';
    loadMedia(photo, post.imageUrl, post.mediaKey, labels.photoEditUnavailable || 'Photo unavailable', labels.loading || '…'); article.appendChild(photo);
    var actions = el('div', 'post-actions'), like = button('like', labels.like || 'Like', 'heart', post.id, undefined, 'like' + (post.liked ? ' liked' : ''));
    like.setAttribute('aria-pressed', post.liked ? 'true' : 'false'); like.appendChild(el('span', 'count', post.likes || 0)); actions.appendChild(like);
    var comments = button('comments', labels.comments || 'Comments', 'comment', post.id, undefined, 'comments'); comments.appendChild(el('span', 'count', post.comments || 0)); actions.appendChild(comments);
    var collections = state.features && state.features.collections;
    var save = button(collections ? 'chooseCollection' : 'savePost', (collections && labels.chooseCollection) || labels.savePost || 'Save', 'bookmark', post.id, undefined, 'save' + (post.saved ? ' saved' : ''));
    save.setAttribute('aria-pressed', post.saved ? 'true' : 'false'); actions.appendChild(save); article.appendChild(actions);
    if (post.caption) {
      var caption = el('p', 'post-caption'); caption.setAttribute('cohinline', ''); caption.appendChild(el('b', '', post.author.displayName + '\u00a0'));
      String(post.caption).split(/(#[^\s#]+)/g).forEach(function (part) { caption.appendChild(part.charAt(0) === '#' ? el('span', 'tag', part) : document.createTextNode(part)); }); article.appendChild(caption);
    }
    var timestamp = age(post.createdAt, state); if (post.photoCount > 1) timestamp += ' · ' + post.photoIndex + '/' + post.photoCount;
    article.appendChild(el('div', 'post-time', timestamp)); (parent || content).appendChild(article);return article;
  }
  function rectValid(rect) { return rect && [rect.left, rect.top, rect.width, rect.height].every(function (value) { return typeof value === 'number' && isFinite(value); }) && rect.width >= 64 && rect.width <= 2048 && rect.height >= 64 && rect.height <= 4096; }
  function applyRect(rect) {
    root.style.left = rect.left + 'px'; root.style.top = rect.top + 'px'; root.style.width = rect.width + 'px'; root.style.height = rect.height + 'px';
    if (current && current.state.route === 'feed') Array.prototype.forEach.call(content.querySelectorAll('.post-photo'), function (photo) { photo.style.height = Math.round(rect.width / 1.21) + 'px'; });
    if (visible) setVisible(true);
  }
  function render(envelope) {
    var state = envelope.state, previous = current, sameAccount = previous && previous.hostInstance === envelope.hostInstance && (previous.state.me ? previous.state.me.id : null) === (state.me ? state.me.id : null);
    var active=document.activeElement, formFocus=active&&active.getAttribute&&active.getAttribute('data-form-field')?{key:formKey(previous),field:active.getAttribute('data-form-field'),start:active.selectionStart,end:active.selectionEnd}:null;
    var oldThread=content.querySelectorAll('[data-social-scroll]')[0],threadScroll=oldThread?{top:oldThread.scrollTop,height:oldThread.scrollHeight,view:oldThread.clientHeight,nearEnd:oldThread.scrollHeight-oldThread.scrollTop-oldThread.clientHeight<48}:null;
    readForm();
    var oldInput = captionField(), inputFocused = oldInput && document.activeElement === oldInput, selectionStart = oldInput && oldInput.selectionStart, selectionEnd = oldInput && oldInput.selectionEnd;
    readCaption();
    var sameRoute = sameAccount && previous.state.route === state.route && (state.route !== 'create' || draftKey(previous) === draftKey(envelope)) && (state.route !== 'profile' || previous.state.profile && state.profile && previous.state.profile.id === state.profile.id) && (!(previous.state.form || state.form) || formKey(previous)===formKey(envelope));
    var scroll = sameRoute && previous.state.scope === state.scope ? content.scrollTop : 0, oldRail = document.getElementById('stories'), railOffset = sameAccount && oldRail ? oldRail.scrollLeft : 0;
    var droppedIntent = false;
    clearLoads(); current = envelope;
    if (state.route === 'create' && state.draft) draftPreview = {key:draftKey(envelope),total:(state.draft.photos || []).length ? (state.draft.photos || []).length + 1 : 0,started:0,loaded:0,failed:false,rendering:true};
    queue = queue.filter(function (item) {
      if (item.message.frameId === envelope.frameId && item.message.hostInstance === envelope.hostInstance) return true;
      // Rebind only a never-written composer action whose exact draft and media
      // are unchanged. Written actions always wait for their original ACK.
      var before = previous && previous.state.draft, after = state.draft;
      if (!item.media && sameRoute && state.route === 'create' && item.draftKey === draftKey(envelope) && !state.busy && before && after && !after.pending && before.kind === after.kind && before.index === after.index && JSON.stringify(before.photos) === JSON.stringify(after.photos) && JSON.stringify(before.location) === JSON.stringify(after.location) && after.actions && after.actions[item.message.action]) {
        item.message.frameId = envelope.frameId;return true;
      }
      var sameCaption=item.message.action!=='saveCaption'||(previous.state.editPost&&state.editPost&&previous.state.editPost.id===state.editPost.id&&previous.state.editPost.caption===state.editPost.caption);
      if (!item.media && sameRoute && state.form && item.formKey===formKey(envelope) && !state.busy && sameCaption && /^(formInput|sendMessage|runSearch|searchKind|reply|sendReport|saveProfile|saveCaption|createCollection|renameCollection|connect)$/.test(item.message.action)) {item.message.frameId=envelope.frameId;return true;}
      if (!item.media && item.message.action !== 'draftCaption' && item.message.action !== 'formInput' && sameAccount) droppedIntent = true;
      return false;
    });
    document.documentElement.lang = state.language || 'en'; debug.frameId = envelope.frameId; debug.renders++;
    applyRect(state.rect);
    root.setAttribute('aria-busy', state.busy ? 'true' : 'false');
    var labels = state.labels || {}; document.getElementById('title').textContent = labels.brand || 'Zoigram';
    var back = document.getElementById('back'); clear(back); back.disabled = !!state.busy; back.setAttribute('data-action', state.menu ? 'closeMenu' : 'back'); back.setAttribute('data-id', state.menu ? state.menu.id : ''); back.appendChild(icon('back'));
    back.setAttribute('aria-label', state.menu ? state.menu.dismissLabel || labels.cancel || 'Cancel' : labels.back || 'Back');
    var header = document.getElementById('header-actions'); clear(header);
    [['notifications', 'heart', state.unreadNotifications], ['conversations', 'send', state.unreadMessages]].forEach(function (item) {
      var label = labels[item[0]] || (item[0] === 'notifications' ? 'Notifications' : 'Messages');
      var action = button(item[0], label, item[1]); if (item[2] > 0) action.appendChild(el('span', 'live-count', Math.min(99, item[2]))); header.appendChild(action);
    });
    status.textContent = state.error || (droppedIntent ? labels.updatedRetry || 'The page changed. Please try that action again.' : state.notice) || listWindowNotice(state); status.hidden = !status.textContent;
    status.setAttribute('data-error', state.error ? 'true' : 'false');
    // Cohtml does not reliably reflect the hidden property back to the initial
    // HTML attribute. Set display explicitly so failures and confirmations show.
    status.style.display = status.textContent ? 'block' : 'none';
    clear(content); content.className = ''; root.className = ''; navigation.style.display = 'flex';
    var routes = routeRenderer(state.route), metadata = state.route !== 'feed' && routes ? routes.render(state, routeApi(state)) : null;
    if (metadata) {
      document.getElementById('title').textContent = metadata.title || labels.title || labels.brand || 'Zoigram';
      document.getElementById('title').className = 'route-title';
      if (metadata.hideNav) navigation.style.display = 'none';
      if (metadata.hideHeaderActions) clear(header);
      if (state.route === 'profile' && state.profile) {clear(header);header.appendChild(button(state.profile.isSelf ? 'settings' : 'profileMenu', labels.settings || 'Settings', 'more', state.profile.id));}
      if (state.route === 'story') {root.className = 'route-story'; clear(header);}
    } else {
    document.getElementById('title').className = labels.brand && labels.brand !== 'Zoigram' ? 'brand' : 'brand wordmark'; renderStories(state, labels);
    var tabs = el('div', 'tabs'); [['all', labels.forYou || 'For you'], ['following', labels.following || 'Following']].forEach(function (item) {
      var tab = button('scope', item[1], null, undefined, item[0], state.scope === item[0] ? 'active' : 'plain'); tab.setAttribute('aria-pressed', state.scope === item[0] ? 'true' : 'false'); tab.textContent = item[1]; tabs.appendChild(tab);
    }); content.appendChild(tabs); renderAnnouncements(state);
    (state.posts || []).forEach(function (post) { renderPost(post, state); });
    if (!(state.posts || []).length) {
      var empty = { en: 'No photos yet.', ru: 'Пока нет фотографий.', fr: 'Aucune photo pour le moment.', de: 'Noch keine Fotos.', ko: '아직 사진이 없습니다.', zh: '暂无照片。' };
      var panel = el('div', 'feed-empty');
      panel.appendChild(icon('image'));
      if (!state.error || state.busy) panel.appendChild(el('strong', '', state.busy ? labels.loading || '…' : labels.emptyFeed || empty[state.language] || empty.en));
      if (state.me && !state.busy) {
        var emptyAction = state.error ? 'refresh' : state.scope === 'following' ? 'search' : 'create';
        var retry = { en: 'Retry', ru: 'Повторить', de: 'Erneut versuchen', fr: 'Réessayer', ko: '다시 시도', zh: '重试' };
        var emptyLabel = emptyAction === 'refresh' ? labels.retry || retry[state.language] || retry.en : emptyAction === 'search' ? labels.search || 'Search' : labels.create || 'Create';
        panel.appendChild(captionButton(emptyAction, emptyLabel, undefined, 'feed-empty-action'));
      }
      content.appendChild(panel);
    }
    if (state.hasMore) content.appendChild(captionButton('more', labels.more || 'More', undefined, 'live-more'));
    }
    clear(navigation); [[state.route === 'feed' ? 'refresh' : 'feed', 'home', labels.feed || 'Feed', state.route === 'feed' ? 'active' : ''], ['search', 'search', labels.search || 'Search', state.route === 'search' ? 'active' : ''], ['create', 'compose', labels.create || 'Create', 'create'], ['me', 'user', labels.profile || 'Profile', state.route === 'profile' ? 'active' : '']].forEach(function (item) {
      var node = button(item[0], item[2], item[1], undefined, undefined, item[3] || 'plain'); node.appendChild(el('span', '', item[2])); navigation.appendChild(node);
      if (item[3] === 'active' || (item[0] === 'create' && state.route === 'create')) node.setAttribute('aria-current', 'page');
    });
    if (!state.me) { navigation.style.display = 'none'; clear(header); }
    back.parentNode.setAttribute('data-header-actions', header.children.length);
    content.setAttribute('aria-label', metadata ? document.getElementById('title').textContent : labels.feed || 'Feed');
    setVisible(!handoff); content.scrollTop = scroll; var rail = document.getElementById('stories'); if (rail) rail.scrollLeft = railOffset;
    Array.prototype.forEach.call(root.querySelectorAll('button'), function (node) { node.disabled = node.disabled || !!state.busy; });
    var input = captionField(), key = draftKey(envelope);
    if (input && state.draft && !state.draft.pending && captionBuffer && captionBuffer.key === key) {
      input.value = captionBuffer.value;
      if (inputFocused && sameRoute && input.focus) {input.focus(); if (input.setSelectionRange && typeof selectionStart === 'number') input.setSelectionRange(selectionStart, selectionEnd);}
    } else if (input && state.draft) captionBuffer = {key:key,value:state.draft.caption || '',dirty:false};
    if (input && captionBuffer && captionBuffer.dirty) {clearTimeout(captionTimer);captionTimer = setTimeout(queueCaption,350);}
    restoreForm(envelope,state.menu ? null : formFocus);
    if(routes&&routes.update)routes.update(state,routeApi(state));
    renderMenus(state);
    if (draftPreview) draftPreview.rendering = false;
    syncDraftPreview();
    flush();
    var thread=content.querySelectorAll('[data-social-scroll]')[0],oldMessages=previous&&previous.state.social&&previous.state.social.messages||[],newMessages=state.social&&state.social.messages||[];
    var prepended=sameRoute&&oldMessages.length&&newMessages.length&&oldMessages[0].id!==newMessages[0].id&&oldMessages[oldMessages.length-1].id===newMessages[newMessages.length-1].id;
    var submitted=state.route==='comments'&&state.social&&state.social.submittedCommentId,submittedBuffer=submitted&&formBuffer(envelope),followReply=false;
    if(submittedBuffer){followReply=sameRoute&&submittedBuffer.submittedCommentId!==submitted;submittedBuffer.submittedCommentId=submitted;}
    function restoreThread(){if(!thread)return;if(followReply)thread.scrollTop=thread.scrollHeight;else if(prepended&&threadScroll)thread.scrollTop=threadScroll.top+Math.max(0,thread.scrollHeight-threadScroll.height);else if(state.route==='messages'&&(!sameRoute||!threadScroll||threadScroll.nearEnd))thread.scrollTop=thread.scrollHeight;else if(sameRoute&&threadScroll)thread.scrollTop=threadScroll.top;}
    restoreThread();
    // First Cohtml layout can occur after style assignment; repeat only once.
    var frame = envelope.frameId; setTimeout(function () { if (current && current.frameId === frame && visible) { content.scrollTop = scroll; if (rail) rail.scrollLeft = railOffset;restoreThread(); setVisible(true); } }, 32);
  }
  function routeApi(state) {return {content:content, el:el, button:button, captionButton:captionButton, icon:icon, avatar:avatar, presenceText:presenceText, presenceWords:presenceWords, authorName:authorName, loadMedia:loadMedia, enqueue:enqueue, age:age, labels:state.labels || {}, state:state, localPhoto:localPhoto,renderPost:renderPost};}
  function menuActionAllowed(action, target) {
    var menu = current && current.state.menu;
    if (!menu) return true;
    if (action === 'closeMenu') return String(target) === String(menu.id);
    return (menu.items || []).some(function (item) { return item.action === action && !item.disabled && (item.id === undefined || String(item.id) === String(target)); });
  }
  function renderMenus(state) {
    var api = routeApi(state); api.content = menus; api.root = root;
    if (window.ZoigramPhoneMenus) window.ZoigramPhoneMenus.render(state, api); else clear(menus);
    var open = !!state.menu;
    content.setAttribute('aria-hidden', open ? 'true' : 'false');
    navigation.setAttribute('aria-hidden', open ? 'true' : 'false');
    content.style.overflowY = open ? 'hidden' : '';
    content.style.pointerEvents = open ? 'none' : '';
    var active = document.activeElement;
    if (open && active && content.contains(active) && active.blur) active.blur();
    [content, navigation, document.getElementById('header-actions')].forEach(function (area) {
      if (open) ['button','input','textarea','select'].forEach(function (tag) { Array.prototype.forEach.call(area.querySelectorAll(tag), function (node) { node.disabled = true; }); });
    });
  }
  function consumeMotion(motion) {
    if (!current || !motion || motion.version !== 1 || motion.hostInstance !== host || motion.frameId !== current.frameId) return;
    var state = current.state;
    if (state.story) {if (typeof motion.storyProgress === 'number') state.story.progress = Math.max(0,Math.min(1,motion.storyProgress)); state.story.running = motion.storyRunning === true;}
    if (state.profile && motion.creatorPower) state.profile.creatorPower = motion.creatorPower;
    if (state.photoEdit && motion.photoEdit) Object.keys(motion.photoEdit).forEach(function (key) { if (key === 'remainingSeconds' || key === 'remainingText' || key === 'actions') state.photoEdit[key] = motion.photoEdit[key]; });
    var r = routeRenderer(); if (r && r.update) r.update(state,routeApi(state));
    renderMenus(state);
  }
  function consumeState(envelope) {
    if (windowBlurred || disposed) return;
    if (!envelope || envelope.version !== 1 || typeof envelope.closed !== 'boolean' || typeof envelope.hostInstance !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(envelope.hostInstance)) { suspendInput(); return; }
    if (host !== envelope.hostInstance) { hideClosed(); captionBuffer = null;formBuffers={};formOrder=[]; host = envelope.hostInstance; sequence = 0; senderReady = false; }
    if (envelope.closed) { hideClosed(); return; }
    if (!envelope.state || envelope.state.version !== 1 || envelope.state.frameId !== envelope.frameId || !supportedRoute(envelope.state.route) || !rectValid(envelope.state.rect)) { suspendInput(); return; }
    if (suspendedFrame) {
      current = suspendedFrame; suspendedFrame = null;
      render(envelope);
      return;
    }
    if (current && current.frameId === envelope.frameId) {
      var old = current.state.rect, next = envelope.state.rect;
      if (old.left !== next.left || old.top !== next.top || old.width !== next.width || old.height !== next.height) { current.state.rect = next; applyRect(next); }
      return;
    }
    if (composition) {
      if (composition.key === editorKey(envelope) && !envelope.state.menu && !(envelope.state.draft && envelope.state.draft.pending)) { deferredState = envelope; return; }
      resetComposition();
    }
    // Do not replace a button between its physical press and release.
    if (downTarget) { pointerState = envelope; return; }
    render(envelope);
  }
  function sequenceRecord(value, expectedHost) {
    return value && value.version === 1 && value.hostInstance === expectedHost && typeof value.seq === 'number' && isFinite(value.seq) && value.seq > 0 && value.seq <= 1000000000 && value.seq % 1 === 0 && typeof value.frameId === 'string' && /^[A-Za-z0-9_:-]{1,256}$/.test(value.frameId);
  }
  function bootstrapSender() {
    if (senderReady || !current) return Promise.resolve();
    var expectedHost = host;
    return Promise.all([cfg('ack'), cfg('action')]).then(function (values) {
      if (host !== expectedHost || !current) return;
      var ack = sequenceRecord(values[0], host) ? values[0] : null;
      var pending = sequenceRecord(values[1], host) && typeof values[1].action === 'string' && /^[A-Za-z]{1,64}$/.test(values[1].action) ? values[1] : null;
      sequence = Math.max(sequence, ack ? ack.seq : 0, pending ? pending.seq : 0);
      if (pending && (!ack || pending.seq > ack.seq)) {
        // The previous HTML page may have reloaded after its cfg write. Wait
        // for that exact action's ACK instead of overwriting the one-slot queue.
        inflight = { message: pending, media: true, native: !!nativeActions[pending.action], recovered: true };
        if (inflight.native) { handoff = true; setVisible(false); }
      }
      senderReady = true; flush();
    });
  }
  function poll() {
    if (disposed || !ready) return;
    if (windowBlurred) { if (needsInputRelease) releaseInput(); schedule(); return; }
    var revision = focusRevision;
    cfg('state').then(function (state) {
      if (revision !== focusRevision || disposed) return;
      if (!state || state.closed !== false) { consumeState(state); return; }
      return cfg('inputLease').then(function (lease) {
        if (revision !== focusRevision || disposed) return;
        var remaining = leaseRemaining(lease, state);
        if (!remaining) { suspendInput(); return; }
        consumeState(state);
        clearTimeout(leaseTimer);
        if (visible) leaseTimer = setTimeout(suspendInput, remaining);
      });
    }).then(bootstrapSender, function (error) {
      suspendInput(); throw error;
    }).then(function () { return inflight ? cfg('ack') : null; }).then(function (ack) {
      consumeAck(ack);
      if (inflight && inflight.retry && !writing) {
        var item = inflight; writing = true; item.retry = false;
        return cfg('action', item.message).then(function () { writing = false; if (inflight === item && item.native) { handoff = true; setVisible(false); } }, function () { writing = false; if (inflight === item) item.retry = true; });
      }
    }).then(function () {return current && (current.state.route === 'story' || current.state.route === 'profile' || current.state.route === 'photoEdit') ? cfg('motion').then(consumeMotion) : null;}).then(function () { debug.lastError = ''; reportStatus(); schedule(); }, function () { debug.lastError = 'mailbox_read_failed'; reportStatus(); schedule(); });
  }
  function schedule() { if (!disposed) { clearTimeout(pollTimer); pollTimer = setTimeout(poll, visible ? 250 : 1000); } }
  root.addEventListener('mouseenter', function () { if (ready && visible) setHover(true); });
  root.addEventListener('mouseleave', function () { releasePointer(); if (ready) setHover(false); });
  root.addEventListener('mousedown', function (event) {
    if (!visible || event.button > 0) return;
    clearTimeout(synthTimer); synthGuard = null;
    downTarget = actionNode(event.target); downPoint = { x: event.clientX, y: event.clientY };
    clearTimeout(pointerTimer); if (downTarget) pointerTimer = setTimeout(releasePointer, 1500);
  }, true);
  root.addEventListener('mouseup', function (event) {
    if (event.button > 0) return;
    var down = downTarget, point = downPoint, up = actionNode(event.target);
    if (!visible || !down || down.disabled || down !== up || !point || Math.abs(event.clientX - point.x) > 6 || Math.abs(event.clientY - point.y) > 6) { releasePointer(); return; }
    synthGuard = actionIdentity(up); clearTimeout(synthTimer);
    synthTimer = setTimeout(function () { synthGuard = null; }, 500);
    var click;
    try { click = new MouseEvent('click', { bubbles: true, cancelable: true }); } catch (error) { click = document.createEvent('MouseEvents'); click.initEvent('click', true, true); }
    click._zoigramSynthetic = true; up.dispatchEvent(click); releasePointer();
  }, true);
  root.addEventListener('click', function (event) {
    var node = actionNode(event.target);
    if (!event._zoigramSynthetic && synthGuard && synthGuard === actionIdentity(node) && event.detail !== 0) { event.stopImmediatePropagation(); event.preventDefault(); return; }
    if (!visible || !current) return;
    if (!node || node.disabled) return;
    event.preventDefault(); event.stopPropagation();
    var id = node.getAttribute('data-id'), value = node.getAttribute('data-value');
    enqueue(node.getAttribute('data-action'), { id: id === null || id === '' ? undefined : id, value: value === null ? undefined : value }, false);
  }, true);
  root.addEventListener('wheel', function (event) { if (visible) event.stopPropagation(); }, { passive: false });
  root.addEventListener('compositionstart', function (event) { beginComposition(event.target, true); });
  root.addEventListener('compositionend', function (event) { finishComposition(event.target); });
  root.addEventListener('blur', function (event) { finishComposition(event.target); }, true);
  root.addEventListener('keydown', function (event) {
    if (!visible || !current) return;
    if (composition || event.isComposing || event.keyCode === 229 || event.which === 229) { event.stopPropagation(); return; }
    // Cohtml may expose only the legacy numeric key code. Keep IME confirmation
    // and modified Enter untouched; a plain Enter submits only search or a DM.
    if (!(event.key === 'Enter' || event.keyCode === 13 || event.which === 13) || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
    var input = event.target, state = current.state;
    if (!input || !input.getAttribute || !content.contains(input) || input.disabled || state.menu || !state.form || input.getAttribute('data-form-id') !== state.form.id) return;
    var field = input.getAttribute('data-form-field');
    var action = state.route === 'search' && field === 'search' ? 'runSearch' : state.route === 'messages' && field === 'message' ? 'sendMessage' : null;
    if (!action) return;
    event.preventDefault(); event.stopPropagation();
    var submit = content.querySelectorAll('[data-action="' + action + '"]')[0];
    if (!event.repeat && submit && !submit.disabled) enqueue(action, {}, false);
  }, true);
  function captureInput(target) {
    if (!current || current.state.menu || !target || !target.getAttribute || !content.contains(target)) return;
    if(target.getAttribute('data-form-field')) {
      readForm();clearTimeout(formTimer);queueForm();return;
    }
    if (target.getAttribute('data-input') !== 'caption') return;
    var field = target, value = field.value || '', points = value.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[^\uD800-\uDFFF]/g) || [];
    if (points.length > 3000) field.value = points.slice(0,3000).join('');
    readCaption(); clearTimeout(captionTimer); queueCaption();
  }
  root.addEventListener('input', function (event) {
    if (event.isComposing) beginComposition(event.target, false);
    if (composition && composition.node === event.target) {
      readForm(); readCaption();
      if (!composition.explicit && event.isComposing === false) finishComposition(event.target);
      return;
    }
    captureInput(event.target);
  });
  window.addEventListener('resize', function () { if (visible) setVisible(true); });
  window.addEventListener('blur', function () { windowBlurred = true; focusRevision++; suspendInput(); });
  window.addEventListener('focus', function () { windowBlurred = false; });
  window.addEventListener('beforeunload', function () { disposed = true; clearTimeout(pollTimer); hideClosed(); });
  function initialize() { if (ready || disposed) return; ready = true; debug.ready = true; setVisible(false); poll(); }
  if (window.engine && engine.whenReady) engine.whenReady.then(initialize);
  else if (window.engine && engine.on) engine.on('Ready', initialize);
})();
