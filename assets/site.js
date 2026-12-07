(function(){
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[role="tab"]'));
  if(tabs.length){
    var views = tabs.map(function(t){ return t.getAttribute('data-view'); });
    function show(view){
      if(views.indexOf(view) < 0) view = views[0];
      tabs.forEach(function(t){
        var on = t.getAttribute('data-view') === view;
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
      });
    }
    tabs.forEach(function(t){
      t.addEventListener('click', function(){
        var v = t.getAttribute('data-view'); show(v);
        try{ history.replaceState(null, '', v === views[0] ? location.pathname : '#' + v); }catch(e){ location.hash = v; }
      });
    });
    show((location.hash || '').slice(1));
    window.addEventListener('hashchange', function(){ show(location.hash.slice(1)); });
  }
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.querySelectorAll('.term').forEach(function(b){
    b.addEventListener('click', function(){
      var n = document.getElementById(b.getAttribute('data-note'));
      if(!n) return;
      n.scrollIntoView({behavior: reduce ? 'auto' : 'smooth', block: 'nearest'});
      n.classList.remove('flash'); void n.offsetWidth; n.classList.add('flash');
      setTimeout(function(){ n.classList.remove('flash'); }, 1600);
    });
  });
})();

/* ---- 原文段落 + 我的笔记 ---- */
(function(){
  var main = document.querySelector('main[data-notes]');
  if(!main || !window.fetch || !window.crypto || !crypto.subtle) return;
  var ROOT = main.getAttribute('data-root') || '';
  var REPO = main.getAttribute('data-repo');
  var NOTES = main.getAttribute('data-notes');
  var PARA = main.getAttribute('data-para');
  var ITER = 310000;
  var bar = document.getElementById('orig-bar');
  var KEY = null, SALT = null;

  function b64(s){ var bin = atob(s.replace(/\s/g,'')), u = new Uint8Array(bin.length); for(var i=0;i<bin.length;i++) u[i]=bin.charCodeAt(i); return u; }
  function tob64(u){ var s=''; new Uint8Array(u).forEach(function(c){ s+=String.fromCharCode(c); }); return btoa(s); }
  function hex(h){ var u = new Uint8Array(h.length/2); for(var i=0;i<u.length;i++) u[i]=parseInt(h.substr(i*2,2),16); return u; }
  function esc(t){ var d=document.createElement('div'); d.textContent=t; return d.innerHTML; }
  function utf8b64(s){ return btoa(unescape(encodeURIComponent(s))); }
  function b64utf8(s){ return decodeURIComponent(escape(atob(s.replace(/\s/g,'')))); }
  function ls(k, v){ try{ if(v === undefined) return localStorage.getItem(k); if(v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); }catch(e){ return null; } }

  async function derive(pw, saltHex, iter){
    var base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2', salt:hex(saltHex), iterations:iter, hash:'SHA-256'}, base,
      {name:'AES-GCM', length:256}, true, ['encrypt','decrypt']);
  }
  async function dec(key, rec){
    var pt = await crypto.subtle.decrypt({name:'AES-GCM', iv:b64(rec.iv)}, key, b64(rec.ct));
    return JSON.parse(new TextDecoder().decode(pt));
  }
  async function enc(key, obj){
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var ct = await crypto.subtle.encrypt({name:'AES-GCM', iv:iv}, key, new TextEncoder().encode(JSON.stringify(obj)));
    return {enc:'pbkdf2-sha256/aes-256-gcm', iter:ITER, salt:SALT, iv:tob64(iv), ct:tob64(ct)};
  }
  async function loadStoredKey(){
    var saved = ls('mx_key_' + SALT);
    if(!saved) return null;
    try{ return await crypto.subtle.importKey('raw', b64(saved), {name:'AES-GCM'}, true, ['encrypt','decrypt']); }
    catch(e){ ls('mx_key_' + SALT, null); return null; }
  }
  async function remember(key){
    var raw = await crypto.subtle.exportKey('raw', key);
    ls('mx_key_' + SALT, tob64(raw));
  }
  function setKey(k){ KEY = k; document.dispatchEvent(new Event('mxkey')); }

  /* 原文段落 */
  function renderParas(data){
    document.querySelectorAll('.orig').forEach(function(box){
      var i = +box.getAttribute('data-sec'), sec = data.sections[i];
      if(sec === undefined) return;
      if(sec === null){ box.innerHTML = '<p class="orig-none">本节的原文和上一节在同一段落里，见上一节。</p>'; return; }
      var html = sec.map(function(p){ return '<p>'+esc(p)+'</p>'; }).join('');
      var short = sec.join('').length < 2500;
      var col = box.parentNode, summ = col.querySelector('.summary'), quote = col.querySelector('.quote');
      var label = col.querySelector('.sum-label') || document.createElement('div'); label.className = 'sum-label';
      if(short){
        box.innerHTML = '<details open><summary>原文 · '+sec.length+' 段</summary><div class="orig-text">'+html+'</div></details>';
        col.insertBefore(box, quote || col.querySelector('.sum-label') || summ);
        if(quote) quote.hidden = true;
        label.textContent = '提要';
      }else{
        box.innerHTML = '<details><summary>原文 · '+sec.length+' 段（较长，点开阅读）</summary><div class="orig-text">'+html+'</div></details>';
        label.textContent = '提要 · 导读';
      }
      if(summ && !label.parentNode) col.insertBefore(label, summ);
    });
  }

  var paraRec = null;
  function showBar(text){
    if(!bar) return;
    if(text) bar.querySelector('label').textContent = text;
    bar.hidden = false;
  }
  async function verifyKey(key){
    if(paraRec && paraRec.ct){ renderParas(await dec(key, paraRec)); return true; }
    var r = await fetch(ROOT + 'content/notes/check.json', {cache:'no-cache'});
    if(!r.ok) return true;
    var chk = await r.json();
    var v = await dec(key, chk);
    return v && v.ok === true;
  }
  if(bar){
    bar.addEventListener('submit', async function(ev){
      ev.preventDefault();
      var err = document.getElementById('orig-err'); err.hidden = true;
      var btn = bar.querySelector('button'); btn.disabled = true; btn.textContent = '正在解密…';
      try{
        var key = await derive(document.getElementById('orig-pw').value, SALT, ITER);
        if(!(await verifyKey(key))) throw new Error('bad');
        if(document.getElementById('orig-rem').checked) await remember(key);
        bar.hidden = true;
        setKey(key);
      }catch(e){ err.hidden = false; }
      btn.disabled = false; btn.textContent = '确定';
    });
  }

  async function init(){
    try{ SALT = (await (await fetch(ROOT + 'text/para/salt.txt', {cache:'no-cache'})).text()).trim(); }catch(e){ return; }
    if(PARA){
      try{ paraRec = await (await fetch(PARA, {cache:'no-cache'})).json(); }catch(e){ paraRec = null; }
      if(paraRec && paraRec.sections) renderParas(paraRec);
    }
    var k = await loadStoredKey();
    if(k){
      try{ if(paraRec && paraRec.ct) renderParas(await dec(k, paraRec)); setKey(k); return; }
      catch(e){ ls('mx_key_' + SALT, null); }
    }
    /* 密码框不再自动弹出：只给作者用，访客看到的只是一个小链接 */
    var nb = document.getElementById('mx-notes-btn');
    var locked = !!(paraRec && paraRec.ct);
    if(nb){
      if(locked) nb.textContent = '作者入口：显示原文段落、写笔记（需密码）';
      nb.addEventListener('click', function(e){ e.preventDefault(); showBar(locked ? '输入密码，在每一节下面显示原文，并可以写自己的笔记' : '输入密码，读写自己的笔记'); document.getElementById('orig-pw').focus(); });
    }
  }

  /* 我的笔记 */
  var TOKEN_KEY = 'mx_gh_token';
  var dlg = document.getElementById('mx-token');
  function token(){ return ls(TOKEN_KEY); }
  function openTokenDialog(){ if(dlg && dlg.showModal){ document.getElementById('mx-token-in').value = token() || ''; dlg.showModal(); } }
  document.querySelectorAll('[data-open-token]').forEach(function(a){ a.addEventListener('click', function(e){ e.preventDefault(); openTokenDialog(); }); });
  if(dlg){
    document.getElementById('mx-token-save').addEventListener('click', function(){ var v = document.getElementById('mx-token-in').value.trim(); ls(TOKEN_KEY, v || null); dlg.close(); updateStatusAll(); });
    document.getElementById('mx-token-clear').addEventListener('click', function(){ ls(TOKEN_KEY, null); document.getElementById('mx-token-in').value=''; dlg.close(); updateStatusAll(); });
    document.getElementById('mx-token-cancel').addEventListener('click', function(){ dlg.close(); });
  }

  var notes = {sections:{}}, sha = null;
  async function apiGet(){
    var r = await fetch('https://api.github.com/repos/' + REPO + '/contents/' + NOTES + '?ref=main&t=' + Date.now(),
      {headers:{'Authorization':'Bearer ' + token(), 'Accept':'application/vnd.github+json'}, cache:'no-store'});
    if(r.status === 404) return {sha:null, rec:null};
    if(r.status === 401 || r.status === 403) throw new Error('TOKEN');
    if(!r.ok) throw new Error('读取失败（HTTP ' + r.status + '）');
    var j = await r.json();
    return {sha:j.sha, rec:JSON.parse(b64utf8(j.content))};
  }
  async function fetchNotes(){
    if(token()){
      try{ var g = await apiGet(); sha = g.sha; return g.rec ? await dec(KEY, g.rec) : {sections:{}}; }catch(e){}
    }
    try{
      var r = await fetch(ROOT + NOTES, {cache:'no-cache'});
      if(!r.ok) return {sections:{}};
      return await dec(KEY, await r.json());
    }catch(e){ return {sections:{}}; }
  }
  function fmt(iso){ if(!iso) return ''; var d = new Date(iso); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')+' '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0'); }
  function draftKey(i){ return 'mx_draft_' + NOTES + '_' + i; }
  function updateStatusAll(){
    document.querySelectorAll('.mynote').forEach(function(li){ setStatus(li, li._state || ''); });
  }
  function setStatus(li, state, extra){
    li._state = state;
    var st = li.querySelector('.st');
    var saved = notes.sections[li._i];
    var msg = {'saving':'正在保存到 GitHub…','dirty':'有改动，尚未保存','error':'保存失败：' + (extra||''),'':''}[state] || '';
    if(state === 'error' && extra === 'TOKEN') msg = '保存失败：令牌无效或已过期（重新生成过令牌的话，需要换成新的）';
    if(!msg) msg = saved ? '已保存 · ' + fmt(saved.updated) : '还没有笔记';
    if(state !== 'saving') msg += ' · <a href="#" data-open-token>' + (token() ? '更换令牌' : '设置 GitHub 令牌后才能保存') + '</a>';
    st.innerHTML = msg;
    st.querySelectorAll('[data-open-token]').forEach(function(a){ a.addEventListener('click', function(e){ e.preventDefault(); openTokenDialog(); }); });
  }
  async function save(li){
    if(!token()){ openTokenDialog(); return; }
    var i = li._i, text = li.querySelector('textarea').value;
    setStatus(li, 'saving');
    for(var attempt = 0; attempt < 2; attempt++){
      try{
        var g = await apiGet();
        var cur = g.rec ? await dec(KEY, g.rec) : {sections:{}};
        if(text.trim()) cur.sections[i] = {text:text, updated:new Date().toISOString()};
        else delete cur.sections[i];
        var body = {message:'笔记：' + NOTES.replace('content/notes/','').replace('.json','') + ' §' + (+i + 1),
                    content: utf8b64(JSON.stringify(await enc(KEY, cur)))};
        if(g.sha) body.sha = g.sha;
        var r = await fetch('https://api.github.com/repos/' + REPO + '/contents/' + NOTES,
          {method:'PUT', headers:{'Authorization':'Bearer ' + token(), 'Accept':'application/vnd.github+json'}, body:JSON.stringify(body)});
        if(r.status === 409 || r.status === 422){ continue; }
        if(r.status === 401 || r.status === 403) throw new Error('TOKEN');
        if(!r.ok) throw new Error('HTTP ' + r.status);
        notes = cur; ls(draftKey(i), null); setStatus(li, '');
        return;
      }catch(e){ setStatus(li, 'error', e.message); return; }
    }
    setStatus(li, 'error', '和别处的修改冲突，请刷新页面后再保存');
  }
  document.addEventListener('mxkey', async function(){
    var nb = document.getElementById('mx-notes-btn'); if(nb) nb.hidden = true;
    notes = await fetchNotes();
    document.querySelectorAll('.sec').forEach(function(sec, i){
      var col = sec.querySelector('.notes'); if(!col || col.querySelector('.mynote')) return;
      var li = document.createElement('li'); li.className = 'mynote'; li._i = String(i);
      var saved = notes.sections[i], draft = ls(draftKey(i));
      li.innerHTML = '<div class="head"><b>我的笔记</b><span class="kind">只有你能看到</span></div>' +
        '<textarea rows="4" placeholder="写下你读这一节的想法、疑问、联想……" aria-label="第 '+(i+1)+' 节我的笔记"></textarea>' +
        '<div class="act"><button type="button">保存</button><span class="st"></span></div>';
      var ta = li.querySelector('textarea');
      ta.value = draft !== null ? draft : (saved ? saved.text : '');
      if(ta.value.length > 120) ta.rows = 8;
      col.appendChild(li);
      setStatus(li, draft !== null && (!saved || draft !== saved.text) ? 'dirty' : '');
      ta.addEventListener('input', function(){ ls(draftKey(i), ta.value); setStatus(li, 'dirty'); });
      li.querySelector('button').addEventListener('click', function(){ save(li); });
      ta.addEventListener('keydown', function(e){ if((e.metaKey || e.ctrlKey) && e.key === 's'){ e.preventDefault(); save(li); } });
    });
  });

  init();
})();


/* ---- 栏目标签：手机上横向滑动时，右侧渐隐提示还有更多 ---- */
(function(){
  document.querySelectorAll('.tabs').forEach(function(t){
    function upd(){ t.classList.toggle('more', t.scrollLeft + t.clientWidth < t.scrollWidth - 4); }
    t.addEventListener('scroll', upd, {passive:true}); window.addEventListener('resize', upd); upd();
    var on = t.querySelector('[aria-selected="true"]');
    t.addEventListener('click', function(e){ var b = e.target.closest('button'); if(b && b.scrollIntoView) b.scrollIntoView({block:'nearest', inline:'nearest'}); });
    if(on && on !== t.firstElementChild && on.scrollIntoView) on.scrollIntoView({block:'nearest', inline:'nearest'});
  });
})();

/* ---- 长页面：回到顶部 ---- */
(function(){
  if(document.documentElement.scrollHeight < window.innerHeight * 3) return;
  var b = document.createElement('a');
  b.href = '#'; b.className = 'totop'; b.textContent = '↑ 顶部'; b.setAttribute('aria-label', '回到页面顶部'); b.hidden = true;
  b.addEventListener('click', function(e){ e.preventDefault(); window.scrollTo({top:0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'}); });
  document.body.appendChild(b);
  var tick = false;
  window.addEventListener('scroll', function(){
    if(tick) return; tick = true;
    requestAnimationFrame(function(){ b.hidden = window.scrollY < window.innerHeight * 1.5; tick = false; });
  }, {passive:true});
})();

/* ---- 搜索与索引 ---- */
(function(){
  var main = document.querySelector('main[data-search]');
  if(!main || !window.fetch) return;
  var q = document.getElementById('q'), res = document.getElementById('s-results'), st = document.getElementById('s-status');
  var idxBox = document.getElementById('s-index'), kindsBox = document.getElementById('s-kinds'), termsBox = document.getElementById('s-terms');
  var VOL = ['', '第一卷', '第二卷', '第三卷', '第四卷', '第五卷'];
  var DATA = null, initStatus = st.textContent;
  function esc(t){ var d = document.createElement('div'); d.textContent = t; return d.innerHTML; }
  function url(a){ return 'v' + a.v + '/' + (a.n < 10 ? '0' : '') + a.n + '.html'; }
  function snip(text, w){
    var i = text.indexOf(w);
    if(i < 0) return '';
    var s = Math.max(0, i - 40), e = Math.min(text.length, i + w.length + 60);
    return (s > 0 ? '…' : '') + esc(text.slice(s, i)) + '<mark>' + esc(w) + '</mark>' + esc(text.slice(i + w.length, e)) + (e < text.length ? '…' : '');
  }
  function mark(t, words){ var h = esc(t); words.forEach(function(w){ h = h.split(esc(w)).join('<mark>' + esc(w) + '</mark>'); }); return h; }
  function run(){
    var raw = q.value.trim();
    try{ history.replaceState(null, '', raw ? '#q=' + encodeURIComponent(raw) : location.pathname); }catch(e){}
    if(!raw){ res.innerHTML = ''; st.textContent = initStatus; idxBox.hidden = false; return; }
    idxBox.hidden = true;
    var words = raw.split(/\s+/).filter(Boolean);
    var hits = [];
    DATA.forEach(function(a){
      var termText = a.terms.map(function(t){ return t[0] + ' ' + t[2]; }).join(' ');
      var all = a.t + ' ' + a.g + ' ' + a.x + ' ' + termText;
      if(!words.every(function(w){ return all.indexOf(w) >= 0; })) return;
      var score = 0;
      words.forEach(function(w){
        if(a.t.indexOf(w) >= 0) score += 50;
        if(a.g.indexOf(w) >= 0) score += 10;
        a.terms.forEach(function(t){ if(t[0].indexOf(w) >= 0) score += 8; });
        score += Math.min(10, all.split(w).length - 1);
      });
      var w0 = words[0], where = '';
      var term = a.terms.filter(function(t){ return t[0].indexOf(w0) >= 0; })[0];
      if(term) where = '<b>' + esc(term[0]) + '</b>（' + esc(term[1]) + '）：' + esc(term[2].slice(0, 90)) + (term[2].length > 90 ? '…' : '');
      else if(a.g.indexOf(w0) < 0 && a.t.indexOf(w0) < 0) where = snip(a.x, w0) || snip(termText, w0);
      hits.push({a:a, score:score, where:where});
    });
    hits.sort(function(x, y){ return y.score - x.score || x.a.v - y.a.v || x.a.n - y.a.n; });
    st.textContent = hits.length ? '找到 ' + hits.length + ' 篇' + (hits.length > 80 ? '，只显示前 80 篇' : '') + '。' : '没有找到。换个说法试试，或者用更短的词。';
    res.innerHTML = hits.slice(0, 80).map(function(h){
      var a = h.a;
      return '<li><a href="' + url(a) + '"><span class="n">' + a.n + '</span><span class="t">' + mark(a.t, words) +
        '<span class="d">' + VOL[a.v] + ' · ' + esc(a.d) + ' · ' + esc(a.l) + '</span></span><span class="g">' + mark(a.g, words) +
        (h.where ? '<span class="hit">' + h.where + '</span>' : '') + '</span></a></li>';
    }).join('');
  }
  function buildIndex(){
    var by = {};
    DATA.forEach(function(a){
      a.terms.forEach(function(t){
        var k = t[1]; by[k] = by[k] || {};
        var e = by[k][t[0]] = by[k][t[0]] || {text:t[2], arts:[]};
        if(!e.arts.some(function(x){ return x === a; })) e.arts.push(a);
      });
    });
    var kinds = Object.keys(by).sort(function(x, y){ return Object.keys(by[y]).length - Object.keys(by[x]).length; });
    var cur = kinds[0];
    function show(k){
      cur = k;
      kindsBox.querySelectorAll('button').forEach(function(b){ b.setAttribute('aria-pressed', b.dataset.k === k ? 'true' : 'false'); });
      var terms = Object.keys(by[k]).sort(function(x, y){ return by[k][y].arts.length - by[k][x].arts.length || x.localeCompare(y, 'zh-CN'); });
      termsBox.innerHTML = terms.map(function(t){
        var e = by[k][t];
        return '<details class="termitem"><summary>' + esc(t) + (e.arts.length > 1 ? ' <small>' + e.arts.length + ' 篇</small>' : '') + '</summary><p>' + esc(e.text) + '</p><p class="where">' +
          e.arts.map(function(a){ return '<a href="' + url(a) + '">' + VOL[a.v] + ' ' + a.n + '《' + esc(a.t) + '》</a>'; }).join('、') + '</p></details>';
      }).join('');
    }
    kindsBox.innerHTML = kinds.map(function(k){ return '<button type="button" data-k="' + esc(k) + '">' + esc(k) + ' <small>' + Object.keys(by[k]).length + '</small></button>'; }).join('');
    kindsBox.addEventListener('click', function(e){ var b = e.target.closest('button'); if(b) show(b.dataset.k); });
    show(cur);
  }
  st.textContent = '正在载入索引…';
  fetch(main.getAttribute('data-search')).then(function(r){ return r.json(); }).then(function(d){
    DATA = d; st.textContent = initStatus; buildIndex();
    var t = 0; q.addEventListener('input', function(){ clearTimeout(t); t = setTimeout(run, 150); });
    var m = location.hash.match(/^#q=(.*)$/); if(m){ q.value = decodeURIComponent(m[1]); run(); }
  }).catch(function(){ st.textContent = '索引载入失败，请刷新再试。'; });
})();
