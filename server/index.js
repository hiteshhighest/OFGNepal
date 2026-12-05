import 'dotenv/config';
import express from 'express';
import session from 'express-session';
import sessionFileStore from 'session-file-store';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import nodemailer from 'nodemailer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dataDir=path.join(root,'server','data');
const contentPath=path.join(dataDir,'content.json');
const uploadsDir=path.join(dataDir,'uploads');
const app=express();
const FileStore=sessionFileStore(session);
const port=Number(process.env.PORT||3000);
fs.mkdirSync(dataDir,{recursive:true});
fs.mkdirSync(uploadsDir,{recursive:true});
if(process.env.NODE_ENV==='production'&&(!process.env.ADMIN_USERNAME||!process.env.ADMIN_PASSWORD||!process.env.SESSION_SECRET||process.env.SESSION_SECRET.length<32))throw new Error('Production requires ADMIN_USERNAME, ADMIN_PASSWORD and a SESSION_SECRET of at least 32 characters.');

app.disable('x-powered-by');
app.use(helmet({contentSecurityPolicy:false,crossOriginEmbedderPolicy:false}));
app.use(express.json({limit:'7mb'}));
app.use(session({store:new FileStore({path:path.join(dataDir,'sessions'),ttl:8*60*60,retries:0}),name:'ofg.admin',secret:process.env.SESSION_SECRET||'local-development-only-change-me',resave:false,saveUninitialized:false,cookie:{httpOnly:true,sameSite:'strict',secure:process.env.NODE_ENV==='production',maxAge:8*60*60*1000}}));
const readContent=()=>JSON.parse(fs.readFileSync(contentPath,'utf8'));
const writeContent=data=>{const temp=contentPath+'.tmp';fs.writeFileSync(temp,JSON.stringify(data,null,2));fs.renameSync(temp,contentPath)};
const adminOnly=(req,res,next)=>req.session?.isAdmin?next():res.status(401).json({error:'Sign in required.'});
const sameOrigin=(req,res,next)=>{const origin=req.get('origin');if(!origin)return res.status(403).json({error:'Request origin was not accepted.'});try{const parsed=new URL(origin);const configured=process.env.PUBLIC_ORIGIN;if(configured){if(parsed.origin!==new URL(configured).origin)return res.status(403).json({error:'Request origin was not accepted.'})}else if(process.env.NODE_ENV==='production'){if(parsed.host!==req.get('host'))return res.status(403).json({error:'Request origin was not accepted.'})}else{const isLoopback=h=>h==='localhost'||h==='127.0.0.1'||h==='[::1]';if(parsed.host!==req.get('host')&&!(isLoopback(parsed.hostname)&&isLoopback(req.hostname)))return res.status(403).json({error:'Request origin was not accepted.'})}}catch{return res.status(403).json({error:'Request origin was not accepted.'})}next()};
const loginLimit=rateLimit({windowMs:15*60*1000,limit:8,standardHeaders:true,legacyHeaders:false,message:{error:'Too many sign-in attempts. Try again later.'}});
const clean=s=>typeof s==='string'?s.trim():'';
app.get('/api/public',(req,res)=>{const data=readContent();res.json({programs:data.programs,gallery:data.gallery,team:data.team})});
app.get('/api/admin/me',(req,res)=>res.status(req.session?.isAdmin?200:401).json({authenticated:!!req.session?.isAdmin}));
app.post('/api/admin/login',sameOrigin,loginLimit,(req,res)=>{const user=clean(req.body?.username),pass=typeof req.body?.password==='string'?req.body.password:'';if(!process.env.ADMIN_USERNAME||!process.env.ADMIN_PASSWORD||!process.env.SESSION_SECRET)return res.status(503).json({error:'Admin sign-in is not configured. Set the admin values in .env.'});if(user!==process.env.ADMIN_USERNAME||pass!==process.env.ADMIN_PASSWORD)return res.status(401).json({error:'Username or password was not accepted.'});req.session.regenerate(err=>{if(err)return res.status(500).json({error:'Could not start a secure session.'});req.session.isAdmin=true;res.json({authenticated:true})})});
app.post('/api/admin/logout',sameOrigin,adminOnly,(req,res)=>req.session.destroy(()=>{res.clearCookie('ofg.admin',{httpOnly:true,sameSite:'strict',secure:process.env.NODE_ENV==='production'});res.json({ok:true})}));
app.get('/api/admin/content',adminOnly,(req,res)=>res.json(readContent()));
app.post('/api/admin/image',sameOrigin,adminOnly,(req,res)=>{const {dataUrl}=req.body||{};const match=typeof dataUrl==='string'&&dataUrl.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/);if(!match)return res.status(400).json({error:'Choose a JPG, PNG, WEBP or GIF image.'});const buffer=Buffer.from(match[2],'base64');if(!buffer.length||buffer.length>5*1024*1024)return res.status(400).json({error:'Image must be smaller than 5 MB.'});const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif'}[match[1]];const filename=`${randomUUID()}.${ext}`;fs.writeFileSync(path.join(uploadsDir,filename),buffer,{flag:'wx'});res.json({image:`/uploads/${filename}`})});
app.put('/api/admin/content',sameOrigin,adminOnly,(req,res)=>{const input=req.body;if(!input||!Array.isArray(input.programs)||!Array.isArray(input.gallery)||!Array.isArray(input.team))return res.status(400).json({error:'Content format was not accepted.'});for(const key of ['programs','gallery','team']){if(input[key].length>100||input[key].some(x=>!x||typeof x.title!=='string'||typeof x.description!=='string'||typeof x.image!=='string'))return res.status(400).json({error:'One or more content entries are incomplete.'})}writeContent({programs:input.programs,gallery:input.gallery,team:input.team});res.json({ok:true})});
function mailer(){if(!process.env.SMTP_HOST||!process.env.SMTP_USER||!process.env.SMTP_PASS||!process.env.MAIL_FROM)return null;return nodemailer.createTransport({host:process.env.SMTP_HOST,port:Number(process.env.SMTP_PORT||587),secure:process.env.SMTP_SECURE==='true',auth:{user:process.env.SMTP_USER,pass:process.env.SMTP_PASS}})}
async function deliver(kind,req,res){const {name,email,message,interest,experience}=req.body||{};if(!clean(name)||!clean(email)||!clean(message))return res.status(400).json({error:'Please complete the required fields.'});if(clean(name).length>140||clean(email).length>254||clean(message).length>8000)return res.status(400).json({error:'Please shorten the information and try again.'});if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean(email)))return res.status(400).json({error:'Enter a valid email address.'});const to=kind==='volunteer'?process.env.VOLUNTEER_TO:process.env.CONTACT_TO;const transport=mailer();if(!transport||!to)return res.status(503).json({error:'Email delivery is not configured yet. Please try again later.'});const lines=[`Name: ${clean(name).replace(/[\r\n]/g,' ')}`,`Email: ${clean(email)}`,...(interest?[`Interest: ${clean(interest)}`]:[]),...(experience?[`Experience/interests: ${clean(experience)}`]:[]),'',clean(message)];try{await transport.sendMail({from:process.env.MAIL_FROM,to,replyTo:clean(email),subject:kind==='volunteer'?'OFG Nepal volunteer application':'OFG Nepal website message',text:lines.join('\n')});res.json({sent:true})}catch(err){console.error('Email delivery failed:',err.message);res.status(502).json({error:'Email could not be delivered right now. Please try again later.'})}}
const formLimit=rateLimit({windowMs:60*60*1000,limit:8,standardHeaders:true,legacyHeaders:false,message:{error:'Too many messages were sent from this connection. Please try again later.'}});
app.post('/api/contact',sameOrigin,formLimit,(req,res)=>deliver('contact',req,res));
app.post('/api/volunteer',sameOrigin,formLimit,(req,res)=>deliver('volunteer',req,res));
app.use('/uploads',express.static(uploadsDir,{immutable:true,maxAge:'1y',dotfiles:'deny'}));
if(process.env.NODE_ENV==='production'){app.use(express.static(path.join(root,'dist')));app.get('*',(req,res)=>res.sendFile(path.join(root,'dist','index.html')))}
else app.get('/',(req,res)=>res.status(404).send('Frontend is served separately by the Vite development server.'));
app.listen(port,()=>console.log(`OFG Nepal API listening on http://localhost:${port}`));
