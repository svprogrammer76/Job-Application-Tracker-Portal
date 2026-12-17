const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Store } = require('./store');

const stages = ['SAVED', 'APPLIED', 'OA', 'SCREEN', 'TECH', 'HM', 'OFFER', 'REJECT', 'WITHDRAWN', 'ACCEPTED'];
const store = new Store(process.env.DATA_FILE);
const webRoot = path.join(__dirname, '..', 'web');
const json = (res, status, value) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS' }); res.end(JSON.stringify(value)); };
const readBody = req => new Promise((resolve, reject) => { let raw = ''; req.on('data', x => { raw += x; if (raw.length > 3_000_000) reject(new Error('Request too large')); }); req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error('Invalid JSON')); } }); req.on('error', reject); });
const safe = p => path.normalize(path.join(webRoot, p)).startsWith(webRoot);
function summary() {
  const apps = store.all('applications'), active = apps.filter(a => !['REJECT','WITHDRAWN'].includes(a.stage));
  const funnel = Object.fromEntries(stages.map(s => [s, apps.filter(a => a.stage === s).length]));
  const week = Date.now() - 7 * 86400000;
  return { total: apps.length, active: active.length, interviews: apps.filter(a => ['SCREEN','TECH','HM'].includes(a.stage)).length, offers: apps.filter(a => ['OFFER','ACCEPTED'].includes(a.stage)).length, responseRate: apps.length ? Math.round(apps.filter(a => !['SAVED','APPLIED'].includes(a.stage)).length / apps.length * 100) : 0, thisWeek: apps.filter(a => Date.parse(a.createdAt) >= week).length, funnel, perWeek: Array.from({length: 8}, (_, i) => { const start = new Date(); start.setDate(start.getDate() - (7 * (7-i) + start.getDay())); start.setHours(0,0,0,0); const end = new Date(start); end.setDate(end.getDate()+7); return { week: start.toISOString().slice(0,10), count: apps.filter(a => Date.parse(a.createdAt) >= +start && Date.parse(a.createdAt) < +end).length }; }) };
}
function appDetail(app) { return { ...app, tasks: store.all('tasks').filter(t => t.applicationId === app.id), notes: store.all('notes').filter(n => n.applicationId === app.id), documents: store.all('documents').filter(d => d.applicationId === app.id), contacts: store.all('contacts').filter(c => c.applicationId === app.id) }; }
async function route(req, res) {
  if (req.method === 'OPTIONS') return json(res, 204, {});
  const url = new URL(req.url, 'http://localhost'); const p = url.pathname;
  try {
    if (p.startsWith('/api/')) {
      const body = ['POST','PATCH','PUT'].includes(req.method) ? await readBody(req) : {};
      if (p === '/api/health') return json(res, 200, { ok: true });
      if (p === '/api/auth/register' || p === '/api/auth/login') {
        if (!body.email || !body.password || body.password.length < 8) return json(res, 400, { error: 'Email and password (8+ characters) are required.' });
        const users = store.all('users'); let user = users.find(u => u.email.toLowerCase() === body.email.toLowerCase());
        if (p.endsWith('register')) { if (user) return json(res, 409, { error: 'An account with this email already exists.' }); const salt = crypto.randomBytes(16).toString('hex'); const hash = crypto.scryptSync(body.password, salt, 64).toString('hex'); user = store.create('users', { email: body.email.toLowerCase(), name: body.name || body.email.split('@')[0], salt, hash }); }
        else if (!user || crypto.scryptSync(body.password, user.salt, 64).toString('hex') !== user.hash) return json(res, 401, { error: 'Email or password is incorrect.' });
        const token = crypto.randomUUID(); return json(res, 200, { token, user: { id: user.id, email: user.email, name: user.name } });
      }
      if (p === '/api/applications' && req.method === 'GET') { const q = (url.searchParams.get('q') || '').toLowerCase(); const items = store.all('applications').filter(a => !q || [a.roleTitle,a.companyName,a.location,a.stage].some(x => (x||'').toLowerCase().includes(q))).sort((a,b) => b.createdAt.localeCompare(a.createdAt)); return json(res,200,items.map(appDetail)); }
      if (p === '/api/applications' && req.method === 'POST') { if (!body.roleTitle?.trim()) return json(res,400,{error:'Role title is required.'}); const app = store.create('applications',{ roleTitle:body.roleTitle.trim(), companyName:body.companyName?.trim() || 'Company to research', location:body.location||'', source:body.source||'', url:body.url||'', salaryNote:body.salaryNote||'', jdText:body.jdText||'', skills:extract(body.jdText||''), stage:stages.includes(body.stage)?body.stage:'SAVED', statusNote:body.statusNote||'' }); return json(res,201,appDetail(app)); }
      if (p === '/api/reports/summary') return json(res,200,summary());
      if (p === '/api/tasks' && req.method === 'GET') return json(res,200,store.all('tasks').map(t => ({...t, application:store.all('applications').find(a=>a.id===t.applicationId)})).sort((a,b)=>a.dueAt.localeCompare(b.dueAt)));
      if (p === '/api/tasks' && req.method === 'POST') { if (!body.applicationId || !body.title || !body.dueAt) return json(res,400,{error:'Application, title and due date are required.'}); if (!store.all('applications').some(a=>a.id===body.applicationId)) return json(res,404,{error:'Application not found.'}); return json(res,201,store.create('tasks',{applicationId:body.applicationId,title:body.title,dueAt:body.dueAt,done:false})); }
      if (p === '/api/contacts' && req.method === 'GET') return json(res,200,store.all('contacts'));
      if (p === '/api/contacts' && req.method === 'POST') { if (!body.name) return json(res,400,{error:'Contact name is required.'}); return json(res,201,store.create('contacts',body)); }
      if (p === '/api/import/csv' && req.method === 'POST') { if (typeof body.csv !== 'string') return json(res,400,{error:'Provide CSV text in the csv field.'}); const rows=parseCsv(body.csv); let imported=0; for(const row of rows){ if(!row.roleTitle) continue; store.create('applications',{roleTitle:row.roleTitle,companyName:row.companyName||'Company to research',url:row.url||'',stage:stages.includes((row.stage||'').toUpperCase())?row.stage.toUpperCase():'SAVED',location:row.location||'',source:row.source||'',skills:[],jdText:''}); imported++; } return json(res,200,{imported}); }
      if (p === '/api/import/quick-add' && req.method === 'POST') { if (!body.url && !body.jdText) return json(res,400,{error:'A job URL or description is required.'}); const title=body.roleTitle || body.jdText?.match(/(?:position|role|job title)\s*[:\-]\s*([^\n]+)/i)?.[1] || 'New opportunity'; const company=body.companyName || body.jdText?.match(/(?:company|at)\s*[:\-]?\s*([^\n]+)/i)?.[1] || 'Company to research'; const a=store.create('applications',{roleTitle:title.trim(),companyName:company.trim(),url:body.url||'',jdText:body.jdText||'',skills:extract(body.jdText||''),stage:'SAVED',location:'',source:'Job URL'}); return json(res,201,appDetail(a)); }
      if (p === '/api/nlp/keywords' && req.method === 'POST') return json(res,200,{skills:extract(body.text||'')});
      const match=p.match(/^\/api\/(applications|tasks|notes|contacts|documents)\/([^/]+)(?:\/([^/]+))?$/);
      if (match) { const [,kind,id,action]=match; const key={applications:'applications',tasks:'tasks',notes:'notes',contacts:'contacts',documents:'documents'}[kind]; const item=store.all(key).find(x=>x.id===id);
        if (kind==='tasks' && action==='ics' && req.method==='GET' && item) { const start=new Date(item.dueAt),end=new Date(+start+30*60000),icsDate=d=>d.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,''); const escIcs=s=>String(s).replace(/\\/g,'\\\\').replace(/,/g,'\\,').replace(/;/g,'\\;').replace(/\n/g,'\\n'); const event=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Job Tracker//Reminders//EN','BEGIN:VEVENT',`UID:${item.id}@jobtracker`,`DTSTAMP:${icsDate(new Date())}`,`DTSTART:${icsDate(start)}`,`DTEND:${icsDate(end)}`,`SUMMARY:${escIcs(item.title)}`,`DESCRIPTION:${escIcs('Job application follow-up reminder')}`,'END:VEVENT','END:VCALENDAR'].join('\r\n'); res.writeHead(200,{'Content-Type':'text/calendar; charset=utf-8','Content-Disposition':`attachment; filename="reminder-${item.id}.ics"`}); return res.end(event); }
        if (!item && kind==='applications') return json(res,404,{error:'Application not found.'});
        if (kind==='applications' && !action && req.method==='GET') return json(res,200,appDetail(item));
        if (kind==='applications' && !action && req.method==='PATCH') { const patch={...body}; delete patch.id; delete patch.createdAt; if(patch.stage&&!stages.includes(patch.stage)) return json(res,400,{error:'Invalid application stage.'}); const next=store.update(key,id,patch); return json(res,200,appDetail(next)); }
        if (kind==='applications' && action==='stage' && req.method==='PATCH') { if(!stages.includes(body.stage)) return json(res,400,{error:'Invalid application stage.'}); const next=store.update(key,id,{stage:body.stage,statusNote:body.note||item.statusNote}); return json(res,200,appDetail(next)); }
        if (kind==='applications' && !action && req.method==='DELETE') { store.remove(key,id); for(const k of ['tasks','notes','documents','contacts']) store.data[k]=store.all(k).filter(x=>x.applicationId!==id); store.save(); return json(res,204,{}); }
        if (kind==='tasks' && action==='complete' && req.method==='PATCH' && item) return json(res,200,store.update(key,id,{done:body.done??!item.done}));
        if (['tasks','contacts','notes','documents'].includes(kind) && req.method==='PATCH' && item) return json(res,200,store.update(key,id,body));
        if (kind==='notes' && req.method==='POST') return json(res,201,store.create('notes',{applicationId:id,content:body.content||''}));
        if (kind==='contacts' && req.method==='POST') return json(res,201,store.create('contacts',{...body,applicationId:id}));
        if (kind==='documents' && req.method==='POST') { if(!body.filename||!body.data) return json(res,400,{error:'Filename and file data are required.'}); if(body.data.length>2_000_000) return json(res,413,{error:'File exceeds 1.5 MB.'}); const ext=path.extname(body.filename).toLowerCase(); if(!['.pdf','.doc','.docx','.txt'].includes(ext)) return json(res,400,{error:'Use a PDF, DOC, DOCX or TXT document.'}); const dir=path.join(__dirname,'uploads'); fs.mkdirSync(dir,{recursive:true}); const stored=`${crypto.randomUUID()}${ext}`; fs.writeFileSync(path.join(dir,stored),Buffer.from(body.data,'base64')); return json(res,201,store.create('documents',{applicationId:id,filename:path.basename(body.filename),kind:body.kind||'resume',url:`/api/documents/${stored}`})); }
        if (kind==='documents' && req.method==='GET' && id.match(/^[\w-]+\.[a-z0-9]+$/)) { const file=path.join(__dirname,'uploads',path.basename(id)); if(fs.existsSync(file)){res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':`attachment; filename="${path.basename(file)}"`});return fs.createReadStream(file).pipe(res);} }
        if (item && req.method==='DELETE') { store.remove(key,id); return json(res,204,{}); }
      }
      return json(res,404,{error:'API route not found.'});
    }
    const requested=p==='/'?'/index.html':decodeURIComponent(p); const file=path.resolve(webRoot,'.'+requested); if(!file.startsWith(path.resolve(webRoot)+path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return json(res,404,{error:'Page not found.'}); const ext=path.extname(file); res.writeHead(200,{'Content-Type':({'.html':'text/html','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml'}[ext]||'application/octet-stream')}); fs.createReadStream(file).pipe(res);
  } catch(error) { json(res,400,{error:error.message||'Request failed.'}); }
}
function extract(text) { const patterns=['python','java','javascript','typescript','sql','react','node.js','node','docker','kubernetes','aws','gcp','azure','machine learning','ml','data structures','algorithms','git','rest api','graphql','communication','leadership','figma','excel','salesforce','product management']; const t=text.toLowerCase(); return patterns.filter(s=>new RegExp(`\\b${s.replace(/[.*+?^${}()|[\\]\\\\]/g,'\\$&')}\\b`,'i').test(t)); }
function parseCsv(text){ const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/).filter(Boolean); if(lines.length<2)return[]; const parseLine=line=>{let a=[],v='',q=false;for(let i=0;i<line.length;i++){const c=line[i];if(c==='"'&&line[i+1]==='"'&&q){v+='"';i++;}else if(c==='"')q=!q;else if(c===','&&!q){a.push(v.trim());v='';}else v+=c;}a.push(v.trim());return a;}; const headers=parseLine(lines[0]).map(x=>x.toLowerCase()); return lines.slice(1).map(l=>Object.fromEntries(parseLine(l).map((v,i)=>[headers[i],v]))).map(o=>({roleTitle:o.roletitle||o.role||o.title,companyName:o.companyname||o.company,url:o.url,stage:o.stage,location:o.location,source:o.source})); }
const server=http.createServer(route); if(require.main===module){const port=Number(process.env.PORT||3000);server.listen(port,()=>console.log(`Job Tracker is running at http://localhost:${port}`));}
module.exports={server,store,summary,extract,parseCsv,stages};
