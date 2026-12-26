const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
if (fs.existsSync(path.join(__dirname,'.env'))) process.loadEnvFile(path.join(__dirname,'.env'));
const dataDir = process.env.DATA_DIR || path.join(__dirname,'data');
fs.mkdirSync(dataDir,{recursive:true});
const db = new DatabaseSync(path.join(dataDir,'ofg.sqlite'));
db.exec(`
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL, role TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entries(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', image TEXT NOT NULL DEFAULT '', date TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS hours(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, date TEXT NOT NULL, amount REAL NOT NULL, note TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS attendance(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, event_id INTEGER NOT NULL, status TEXT NOT NULL, UNIQUE(user_id,event_id));
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, type TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, body TEXT NOT NULL, created TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0);
`);
function hash(p){const salt=crypto.randomBytes(16).toString('hex');return salt+':'+crypto.scryptSync(p,salt,64).toString('hex')}
function verify(p,h){try{const [s,k]=h.split(':');return crypto.timingSafeEqual(Buffer.from(k,'hex'),crypto.scryptSync(p,s,64))}catch{return false}}
if(process.env.ADMIN_PASSWORD && !db.prepare("SELECT id FROM users WHERE role='admin'").get()){
 db.prepare('INSERT INTO users(name,email,password,role) VALUES(?,?,?,?)').run('Administrator',(process.env.ADMIN_EMAIL||'admin@ofg.local').toLowerCase(),hash(process.env.ADMIN_PASSWORD),'admin');
}
if(!db.prepare("SELECT key FROM settings WHERE key='seeded'").get()){
 if(!db.prepare('SELECT id FROM entries LIMIT 1').get()){
 const insert=db.prepare('INSERT INTO entries(kind,title,body,image,date,category) VALUES(?,?,?,?,?,?)');
 insert.run('program','Origami in the classroom','A hands-on workshop at Shree Mahendra Saraswoti Basic School, where students explored the joy of making something by hand.','https://images.unsplash.com/photo-1509062522246-3755977927d7?auto=format&fit=crop&w=1100&q=85','','School workshop');
 insert.run('program','Making together at Artbeat','A collaborative origami session with Artbeat Nepal, creating space for young learners to explore patience, focus and imagination.','https://images.unsplash.com/photo-1513364776144-60967b0f800f?auto=format&fit=crop&w=1100&q=85','','Community collaboration');
 insert.run('program','Seven months of small moments','A look back at workshops, community events and volunteer stories from the chapter’s first seven months.','https://images.unsplash.com/photo-1529390079861-591de354faf5?auto=format&fit=crop&w=1100&q=85','','Chapter reflection');
 insert.run('gallery','Learning side by side','A workshop is better when everyone joins in.','https://images.unsplash.com/photo-1509062522246-3755977927d7?auto=format&fit=crop&w=1000&q=85','','');
 insert.run('gallery','Creativity in community','Making room for curiosity and play.','https://images.unsplash.com/photo-1529390079861-591de354faf5?auto=format&fit=crop&w=1000&q=85','','');
 insert.run('gallery','A new fold takes shape','Hands-on learning, one fold at a time.','https://images.unsplash.com/photo-1513364776144-60967b0f800f?auto=format&fit=crop&w=1000&q=85','','');
 insert.run('team','OFG Nepal volunteers','A youth-led team making space for creativity, connection and community service.','https://images.unsplash.com/photo-1529156069898-49953e39b3ac?auto=format&fit=crop&w=900&q=85','','Chapter team');
 }
 db.prepare("INSERT INTO settings(key,value) VALUES('seeded','1')").run();
}
const sessions=new Map();
const attempts=new Map();
function json(res,status,obj,headers={}){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store',...headers});res.end(JSON.stringify(obj))}
function current(req){const token=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('ofg_session='))?.slice(12);const s=sessions.get(token);if(!s||s.until<Date.now()){sessions.delete(token);return null}return db.prepare('SELECT id,name,email,role FROM users WHERE id=?').get(s.id)||null}
function portalSnapshot(id){const account=db.prepare('SELECT name,email FROM users WHERE id=?').get(id),application=db.prepare("SELECT body FROM messages WHERE type='Volunteer application' AND lower(email)=lower(?) ORDER BY id DESC LIMIT 1").get(account.email),vars=application?applicationVars({name:account.name,email:account.email,body:application.body}):{};return {hours:db.prepare('SELECT * FROM hours WHERE user_id=? ORDER BY date DESC,id DESC').all(id),events:db.prepare("SELECT e.*,a.status FROM entries e LEFT JOIN attendance a ON a.event_id=e.id AND a.user_id=? WHERE e.kind='event' ORDER BY e.date").all(id),profile:{name:account.name,email:account.email,phone:vars.phone==='Not provided'?'':vars.phone||'',location:vars.location==='Not provided'?'':vars.location||''}}}
async function body(req){let str='';for await(const chunk of req){str+=chunk;if(str.length>1000000)throw Error('Request too large')}return JSON.parse(str||'{}')}
const str=(v,n=2000)=>String(v||'').trim().slice(0,n);
function need(v,label){if(!v)throw Error(label+' is required');return v}
function date(v){if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||Number.isNaN(Date.parse(v)))throw Error('Valid date required');return v}
function safeImage(v){if(v && !/^https:\/\//i.test(v) && !/^\/uploads\/[a-zA-Z0-9._-]+$/.test(v))throw Error('Use an HTTPS image URL or uploaded image');return v}
const seoPages={
 '/':{title:'Origami For Good Nepal | Origami Workshops & Volunteering',description:'Origami For Good Nepal is a youth-led volunteer organization bringing people together through origami workshops, creative learning and community service.',content:'<section class="home-hero"><div class="wrap hero"><div><p class="eyebrow">Origami For Good Nepal</p><h1>Creative action.<br><em>Lasting impact.</em></h1><p class="lead">A youth-led community in Nepal using origami workshops, creative learning and volunteering to bring people together and support community impact.</p><div class="actions"><a class="btn" href="/get-involved">Volunteer in Nepal</a><a class="text-link" href="/programs">Explore our programs</a></div></div><div class="hero-image" role="img" aria-label="Illustration of an origami crane"><p aria-hidden="true">Paper, patience and purpose</p></div></div></section><section class="block"><div class="wrap"><h2>Youth-led creativity for community impact</h2><p>Origami For Good Nepal creates opportunities for young people to learn, volunteer and connect through hands-on paper folding workshops and community events.</p></div></section>'},
 '/programs':{title:'Origami Workshops & Community Programs | OFG Nepal',description:'Explore origami workshops and community programs in Nepal that encourage creative learning, hands-on activities and youth participation.',content:'<section class="page-intro"><div class="wrap"><p class="eyebrow">Our work</p><h1>Origami workshops and community programs.</h1><p class="lead">Explore hands-on origami workshops, creative learning sessions and community programs led by young volunteers in Nepal.</p></div></section>'},
 '/events':{title:'Origami Workshops & Volunteer Events in Nepal | OFG Nepal',description:'Find upcoming Origami For Good Nepal workshops, volunteer gatherings and community events focused on creativity and service.',content:'<section class="page-intro"><div class="wrap"><p class="eyebrow">Join us</p><h1>Origami workshops and volunteer events.</h1><p class="lead">Browse Origami For Good Nepal workshops, volunteer gatherings and community activities. Check back for newly announced events.</p></div></section>'},
 '/gallery':{title:'Origami For Good Nepal Gallery | Workshops & Community',description:'View moments from origami workshops, youth volunteers and community activities with Origami For Good Nepal.',content:'<section class="page-intro"><div class="wrap"><p class="eyebrow">Chapter moments</p><h1>Origami workshop and community gallery.</h1><p class="lead">See moments from the people, workshops and shared work that make this community.</p></div></section>'},
 '/team':{title:'Our Volunteer Team | Origami For Good Nepal',description:'Meet the youth volunteers behind Origami For Good Nepal and their work in creative learning, origami and community service.',content:'<section class="page-intro"><div class="wrap"><p class="eyebrow">The people behind the folds</p><h1>Meet our volunteer team.</h1><p class="lead">Meet the volunteers who make space for creativity, connection and community service.</p></div></section>'},
 '/get-involved':{title:'Volunteer in Nepal | Origami For Good Nepal',description:'Join Origami For Good Nepal as a volunteer. Share your time, skills and ideas through origami workshops and community activities.',content:'<section class="page-intro"><div class="wrap"><p class="eyebrow">Volunteer</p><h1>Volunteer with Origami For Good Nepal.</h1><p class="lead">Join a youth-led volunteer community in Nepal. Share your time, skills and ideas through origami workshops, creative activities and community events.</p></div></section>'}
};
async function sendMail(m){
 if(!process.env.GMAIL_USER||!process.env.GMAIL_APP_PASSWORD||!process.env.CONTACT_EMAIL)return false;
 const mail=require('nodemailer').createTransport({service:'gmail',auth:{user:process.env.GMAIL_USER,pass:process.env.GMAIL_APP_PASSWORD}});
 await mail.sendMail({from:process.env.GMAIL_USER,to:process.env.CONTACT_EMAIL,replyTo:m.email,subject:'OFG Nepal: '+m.type,text:m.name+' <'+m.email+'>\n\n'+m.body});return true;
}
const defaultTemplates={accepted:'Hello {{name}},\n\nWe are happy to let you know that your volunteer application has been accepted. We look forward to having you with us.\n\nBest,\nOrigami For Good Nepal',rejected:'Hello {{name}},\n\nThank you for applying to volunteer with us. We are unable to offer you a place at this time. We appreciate your interest and wish you the best.\n\nBest,\nOrigami For Good Nepal'};
function getTemplates(){const row=db.prepare("SELECT value FROM settings WHERE key='decision_templates'").get();try{return row?JSON.parse(row.value):defaultTemplates}catch{return defaultTemplates}}
function applicationVars(message){const vars={name:message.name,email:message.email};const labels={age:/^Age$/i,phone:/^Phone number$/i,location:/^Where are you from\?$/i,instagram:/^Instagram Link$/i,grade:/^What grade are you in currently\?/i,activities:/^What activities are you interested/i,experience:/^Do you have any previous volunteering/i,skills:/^Any skills or hobbies/i,origami_skill:/^On a scale of 1 to 10/i,hours:/^How many hours per month/i};const blocks=message.body.split(/\n\n/);for(const block of blocks){const i=block.indexOf('\n');if(i<0)continue;const label=block.slice(0,i).trim(),value=block.slice(i+1).trim();for(const [key,re] of Object.entries(labels))if(re.test(label))vars[key]=value||'Not provided'}return new Proxy(vars,{get:(o,k)=>o[k]||'Not provided'})}
http.createServer(async(req,res)=>{
 try{
 const url=new URL(req.url,'http://localhost');const p=url.pathname;const method=req.method;
 if(p.startsWith('/api/')){
  if(method!=='GET' && req.headers.origin && new URL(req.headers.origin).host!==req.headers.host)return json(res,403,{error:'Invalid origin'});
  const u=current(req);
  if(p==='/api/public'&&method==='GET')return json(res,200,{entries:db.prepare('SELECT * FROM entries ORDER BY id DESC').all()});
  if(p==='/api/me'&&method==='GET')return json(res,200,{user:u,portal:u?.role==='volunteer'?portalSnapshot(u.id):null});
  if(p==='/api/login'&&method==='POST'){
   const b=await body(req);const key=req.socket.remoteAddress;const a=attempts.get(key)||{count:0,until:Date.now()+600000};if(a.until<Date.now()){a.count=0;a.until=Date.now()+600000}if(a.count>=30)return json(res,429,{error:'Try again later'});a.count++;attempts.set(key,a);
   const user=db.prepare('SELECT * FROM users WHERE email=?').get(str(b.email,254).toLowerCase());
   if(!user||!verify(str(b.password,256),user.password))return json(res,401,{error:'Incorrect email or password'});
   attempts.delete(key);const token=crypto.randomBytes(32).toString('hex');sessions.set(token,{id:user.id,until:Date.now()+86400000});
   return json(res,200,{user:{id:user.id,name:user.name,email:user.email,role:user.role},portal:user.role==='volunteer'?portalSnapshot(user.id):null},{'Set-Cookie':'ofg_session='+token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400'+(process.env.NODE_ENV==='production'?'; Secure':'')});
  }
  if(p==='/api/logout'&&method==='POST'){const token=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('ofg_session='))?.slice(12);sessions.delete(token);return json(res,200,{ok:true},{'Set-Cookie':'ofg_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'})}
  if(p==='/api/password'&&method==='POST'){
   if(!u)return json(res,401,{error:'Please sign in'});
   const b=await body(req),newPassword=str(b.password,256),record=db.prepare('SELECT password FROM users WHERE id=?').get(u.id);
   if(!record||!verify(str(b.current_password,256),record.password))return json(res,400,{error:'Current password is incorrect'});
   if(newPassword.length<8)return json(res,400,{error:'New password must be at least 8 characters'});
   db.prepare('UPDATE users SET password=? WHERE id=?').run(hash(newPassword),u.id);return json(res,200,{ok:true});
  }
  if(p==='/api/message'&&method==='POST'){
   const b=await body(req);if(['certificate','origami'].includes(b.type)&&(!u||u.role!=='volunteer'))return json(res,401,{error:'Please sign in with a volunteer account'});const messageType=b.type==='involved'?'Volunteer application':b.type==='certificate'?'Certificate request':b.type==='origami'?'Origami submission':'Contact';const m={type:messageType,name:need(str(b.name,100),'Name'),email:need(str(b.email,254),'Email'),body:need(str(b.body,10000),'Message')};
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m.email))throw Error('Valid email required');
   db.prepare('INSERT INTO messages(type,name,email,body,created) VALUES(?,?,?,?,?)').run(m.type,m.name,m.email,m.body,new Date().toISOString());
   try{await sendMail(m)}catch(e){console.error('Email delivery failed:',e.message)}
   return json(res,200,{ok:true});
  }
  if((p==='/api/submission-upload'||p==='/api/upload')&&method==='POST'){
   if(!u||u.role!=='volunteer')return json(res,401,{error:'Please sign in with a volunteer account'});
   const b=await body(req);const match=/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(b.data||'');if(!match)throw Error('PNG, JPEG or WebP required');
   const image=Buffer.from(match[2],'base64');if(image.length>600000)throw Error('Each image must be under 600 KB');
   const dir=path.join(__dirname,'public','uploads');fs.mkdirSync(dir,{recursive:true});const name=crypto.randomUUID()+'.'+match[1];fs.writeFileSync(path.join(dir,name),image);return json(res,200,{url:'/uploads/'+name});
  }
  if(!u)return json(res,401,{error:'Please sign in'});
  if(p==='/api/portal'&&method==='GET')return json(res,200,portalSnapshot(u.id));
  if(u.role!=='admin')return json(res,403,{error:'Administrator access required'});
  if(p==='/api/users/password'&&method==='POST'){
   const b=await body(req),id=Number(b.user_id),password=str(b.password,256);
   if(password.length<8)return json(res,400,{error:'Password must be at least 8 characters'});
   if(!db.prepare("SELECT id FROM users WHERE id=? AND role='volunteer'").get(id))return json(res,404,{error:'Volunteer not found'});
   db.prepare('UPDATE users SET password=? WHERE id=?').run(hash(password),id);
   for(const [token,session] of sessions)if(session.id===id)sessions.delete(token);
   return json(res,200,{ok:true});
  }
  if(p==='/api/admin'&&method==='GET')return json(res,200,{users:db.prepare("SELECT id,name,email FROM users WHERE role='volunteer' ORDER BY name").all(),hours:db.prepare('SELECT h.*,u.name FROM hours h JOIN users u ON u.id=h.user_id ORDER BY h.date DESC').all(),attendance:db.prepare('SELECT a.*,u.name,e.title FROM attendance a JOIN users u ON u.id=a.user_id JOIN entries e ON e.id=a.event_id').all(),messages:db.prepare('SELECT * FROM messages ORDER BY id DESC').all(),entries:db.prepare('SELECT * FROM entries ORDER BY id DESC').all(),templates:getTemplates()});
  if(p==='/api/admin/reply'&&method==='POST'){const b=await body(req),m=db.prepare("SELECT * FROM messages WHERE id=? AND type='Contact'").get(Number(b.message_id)),subject=need(str(b.subject,250),'Subject'),text=need(str(b.text,20000),'Message');if(!m)return json(res,404,{error:'Contact message not found'});if(!process.env.GMAIL_USER||!process.env.GMAIL_APP_PASSWORD)return json(res,503,{error:'Email delivery is not configured on the server'});const mail=require('nodemailer').createTransport({service:'gmail',auth:{user:process.env.GMAIL_USER,pass:process.env.GMAIL_APP_PASSWORD}});await mail.sendMail({from:process.env.GMAIL_USER,to:m.email,replyTo:process.env.GMAIL_USER,subject,text});return json(res,200,{ok:true})}
  if(p==='/api/admin/templates'&&method==='POST'){const b=await body(req),templates={accepted:need(str(b.accepted,10000),'Accepted message'),rejected:need(str(b.rejected,10000),'Rejected message')};db.prepare("INSERT INTO settings(key,value) VALUES('decision_templates',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(templates));return json(res,200,{ok:true})}
  if(p==='/api/admin/decision'&&method==='POST'){const b=await body(req),decision=b.decision;if(!['accepted','rejected'].includes(decision))throw Error('Choose accepted or rejected');const m=db.prepare("SELECT * FROM messages WHERE id=? AND type='Volunteer application'").get(Number(b.message_id));if(!m)return json(res,404,{error:'Volunteer application not found'});if(!process.env.GMAIL_USER||!process.env.GMAIL_APP_PASSWORD) return json(res,503,{error:'Email delivery is not configured on the server'});const text=need(str(b.text,20000),'Message'),subject=need(str(b.subject,250),'Subject');const mail=require('nodemailer').createTransport({service:'gmail',auth:{user:process.env.GMAIL_USER,pass:process.env.GMAIL_APP_PASSWORD}});await mail.sendMail({from:process.env.GMAIL_USER,to:m.email,replyTo:process.env.GMAIL_USER,subject,text});return json(res,200,{ok:true})}
  if(p==='/api/users'&&method==='POST'){
   const b=await body(req);const email=need(str(b.email,254),'Email').toLowerCase();const pw=str(b.password,256);if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||pw.length<8)throw Error('Valid email and password of at least 8 characters required');
   db.prepare("INSERT INTO users(name,email,password,role) VALUES(?,?,?,'volunteer')").run(need(str(b.name,100),'Name'),email,hash(pw));return json(res,200,{ok:true});
  }
  if(p==='/api/hours'&&method==='POST'){
   const b=await body(req);const amount=Number(b.amount);if(!(Number.isFinite(amount)&&amount!==0&&Math.abs(amount)<=24)||!db.prepare("SELECT id FROM users WHERE id=? AND role='volunteer'").get(Number(b.user_id)))throw Error('Valid volunteer and hours required');
   db.prepare('INSERT INTO hours(user_id,date,amount,note) VALUES(?,?,?,?)').run(Number(b.user_id),date(b.date),amount,need(str(b.note,500),'Activity'));return json(res,200,{ok:true});
  }
  if(p==='/api/attendance'&&method==='POST'){
   const b=await body(req);if(!['attended','missed','pending'].includes(b.status)||!db.prepare("SELECT id FROM users WHERE id=? AND role='volunteer'").get(Number(b.user_id))||!db.prepare("SELECT id FROM entries WHERE id=? AND kind='event'").get(Number(b.event_id)))throw Error('Valid volunteer, event and status required');
   db.prepare('INSERT INTO attendance(user_id,event_id,status) VALUES(?,?,?) ON CONFLICT(user_id,event_id) DO UPDATE SET status=excluded.status').run(Number(b.user_id),Number(b.event_id),b.status);return json(res,200,{ok:true});
  }
  if(p==='/api/entries'&&(method==='POST'||method==='PUT')){
   const b=await body(req);if(!['program','team','gallery','event'].includes(b.kind))throw Error('Invalid section');
   const vals=[b.kind,need(str(b.title,150),'Title'),str(b.body,3000),safeImage(str(b.image,1000)),b.date?date(b.date):'',str(b.category,100)];
   if(b.kind==='event'&&!b.date)throw Error('Event date required');
   if(method==='PUT'){db.prepare('UPDATE entries SET kind=?,title=?,body=?,image=?,date=?,category=? WHERE id=?').run(...vals,Number(b.id))}
   else db.prepare('INSERT INTO entries(kind,title,body,image,date,category) VALUES(?,?,?,?,?,?)').run(...vals);
   return json(res,200,{ok:true});
  }
  if(p==='/api/delete'&&method==='POST'){
   const b=await body(req);if(b.kind==='entry'){db.prepare('DELETE FROM attendance WHERE event_id=?').run(Number(b.id));db.prepare('DELETE FROM entries WHERE id=?').run(Number(b.id))}
   else if(b.kind==='hours')db.prepare('DELETE FROM hours WHERE id=?').run(Number(b.id));
   else if(b.kind==='message')db.prepare('DELETE FROM messages WHERE id=?').run(Number(b.id));
   else if(b.kind==='volunteer'){const id=Number(b.id);if(!Number.isSafeInteger(id)||id<1)throw Error('Invalid volunteer');const volunteer=db.prepare("SELECT id FROM users WHERE id=? AND role='volunteer'").get(id);if(!volunteer)return json(res,404,{error:'Volunteer not found'});db.exec('BEGIN');try{db.prepare('DELETE FROM attendance WHERE user_id=?').run(id);db.prepare('DELETE FROM hours WHERE user_id=?').run(id);db.prepare("DELETE FROM users WHERE id=? AND role='volunteer'").run(id);db.exec('COMMIT')}catch(error){db.exec('ROLLBACK');throw error}for(const [token,session] of sessions)if(session.id===id)sessions.delete(token)}
   else throw Error('Invalid item');return json(res,200,{ok:true});
  }
  return json(res,404,{error:'Not found'});
 }
 if(method!=='GET')return json(res,405,{error:'Method not allowed'});
 const root=path.join(__dirname,'public');const pageRoutes=new Set(Object.keys(seoPages));let file=path.resolve(root,'.'+(pageRoutes.has(p)?(p==='/'?'/index.html':p+'/index.html'):decodeURIComponent(p)));
 if(!file.startsWith(root+path.sep))return json(res,403,{error:'Forbidden'});
 if(!fs.existsSync(file)||!fs.statSync(file).isFile())return json(res,404,{error:'Not found'});
 const ext=path.extname(file);const types={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.jpeg':'image/jpeg','.jpg':'image/jpeg','.jfif':'image/jpeg','.webp':'image/webp'};
 if(ext==='.html'&&pageRoutes.has(p)){
  const seo=seoPages[p];let html=fs.readFileSync(file,'utf8');
  html=html.replace(/<title>[\s\S]*?<\/title>/,`<title>${seo.title.replace(/&/g,'&amp;')}</title>`)
   .replace(/<meta name="description" content="[^"]*">/,`<meta name="description" content="${seo.description}">`)
   .replace(/<meta property="og:title" content="[^"]*">/,`<meta property="og:title" content="${seo.title.replace(/&/g,'&amp;')}">`)
   .replace(/<meta property="og:description" content="[^"]*">/,`<meta property="og:description" content="${seo.description}">`)
   .replace(/<meta name="twitter:title" content="[^"]*">/,`<meta name="twitter:title" content="${seo.title.replace(/&/g,'&amp;')}">`)
   .replace(/<meta name="twitter:description" content="[^"]*">/,`<meta name="twitter:description" content="${seo.description}">`)
   .replace(/<link rel="canonical" href="[^"]*">/,`<link rel="canonical" href="https://ofgnepal.vercel.app${p==='/'?'/':p}">`)
   .replace(/<meta property="og:url" content="[^"]*">/,`<meta property="og:url" content="https://ofgnepal.vercel.app${p==='/'?'/':p}">`)
   .replace('<main id="app"></main>',`<main id="app">${seo.content}</main>`);
  res.writeHead(200,{'Content-Type':types[ext],'X-Content-Type-Options':'nosniff'});res.end(html);return;
 }
 res.writeHead(200,{'Content-Type':types[ext]||'application/octet-stream','X-Content-Type-Options':'nosniff'});fs.createReadStream(file).pipe(res);
 }catch(e){console.error(e.message);if(!res.headersSent)json(res,400,{error:e.message.includes('UNIQUE')?'Email already exists':e.message});else res.end()}
}).listen(Number(process.env.PORT||3000),()=>console.log('OFG Nepal running on http://localhost:'+(process.env.PORT||3000)));

