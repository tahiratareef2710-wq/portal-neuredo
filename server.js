const express=require("express"),Database=require("better-sqlite3"),bcrypt=require("bcryptjs"),jwt=require("jsonwebtoken"),path=require("path");
const SECRET=process.env.JWT_SECRET||"dev-secret-change-me",PORT=process.env.PORT||3000;
const db=new Database(process.env.DB_FILE||path.join(__dirname,"neuredo.db"));db.pragma("journal_mode=WAL");
db.exec(`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT,email TEXT UNIQUE,pass TEXT,role TEXT,grade TEXT DEFAULT '',created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS classes(id INTEGER PRIMARY KEY,code TEXT,title TEXT,teacher_id INT,cohort TEXT,room TEXT,weekday INT,start_time TEXT,end_time TEXT);
CREATE TABLE IF NOT EXISTS enroll(student_id INT,class_id INT);
CREATE TABLE IF NOT EXISTS guardians(parent_id INT,student_id INT);
CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY,user_id INT,text TEXT,is_read INT DEFAULT 0,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS tickets(id INTEGER PRIMARY KEY,user_id INT,kind TEXT,subject TEXT,body TEXT,status TEXT DEFAULT 'open',created_at TEXT DEFAULT CURRENT_TIMESTAMP);`);

function seed(){
  const pw=bcrypt.hashSync("neuredo123",10),ins=db.prepare("INSERT INTO users(name,email,pass,role,grade) VALUES(?,?,?,?,?)");
  const mk=(n,e,r,g="")=>ins.run(n,e,pw,r,g).lastInsertRowid;
  const admin=mk("Registrar Office","admin@neuredo.com","admin"),sarah=mk("Dr. Sarah Lin","teacher@neuredo.com","teacher"),marcus=mk("Prof. Marcus Vance","marcus@neuredo.com","teacher"),elena=mk("Dr. Elena Rostova","elena@neuredo.com","teacher"),
  maya=mk("Maya Turner","student@neuredo.com","student","10th Grade · Section A"),leo=mk("Leo Turner","leo@neuredo.com","student","7th Grade · Section C"),parent=mk("Mr. Turner","parent@neuredo.com","parent");
  const c=db.prepare("INSERT INTO classes(code,title,teacher_id,cohort,room,weekday,start_time,end_time) VALUES(?,?,?,?,?,?,?,?)"),en=db.prepare("INSERT INTO enroll VALUES(?,?)");
  [["CS-402","Advanced Neural Networks & Cognition",sarah,"UG Junior Section B · 42 students","Room 304",[1,3,5],"09:00","10:15"],
   ["PSY-210","Cognitive Ergonomics & Design",marcus,"Design Cohort · 30 students","Design Hall A",[1,2,4],"10:30","12:00"],
   ["CS-201","Data Structures in Cognition",sarah,"Grad Lab Cohort A · 18 students","Computational Lab 2",[2,4],"13:30","14:45"],
   ["HCI-315","Human-Computer Interaction",elena,"Studio Cohort · 24 students","Studio B",[1,3,5],"14:00","15:30"]
  ].forEach(([code,t,tid,co,room,days,s,e])=>days.forEach(d=>{const id=c.run(code,t,tid,co,room,d,s,e).lastInsertRowid;if(code!=="CS-201")en.run(maya,id);if(code==="HCI-315")en.run(leo,id)}));
  db.prepare("INSERT INTO guardians VALUES(?,?)").run(parent,maya);db.prepare("INSERT INTO guardians VALUES(?,?)").run(parent,leo);
  const n=db.prepare("INSERT INTO notifications(user_id,text) VALUES(?,?)");
  [admin,sarah,marcus,elena,maya,leo,parent].forEach(u=>{n.run(u,"Welcome to Neuredo! Complete your profile.");n.run(u,"Timetable updated for next week.")});
}
if(!db.prepare("SELECT COUNT(*) n FROM users").get().n)seed();

const app=express();app.use(express.json({limit:"50kb"}));app.use(express.static(path.join(__dirname,"public")));
const tries=new Map();
const limit=(req,res,next)=>{const k=req.ip,now=Date.now(),a=(tries.get(k)||[]).filter(t=>now-t<9e5);if(a.length>=10)return res.status(429).json({error:"Too many attempts. Try again in 15 minutes."});a.push(now);tries.set(k,a);next()};
const auth=(req,res,next)=>{try{req.user=jwt.verify((req.headers.authorization||"").replace("Bearer ",""),SECRET);next()}catch{res.status(401).json({error:"Please sign in again."})}};
const pub=u=>({id:u.id,name:u.name,email:u.email,role:u.role,grade:u.grade,phone:u.phone,tz:u.tz,handle:u.handle,created_at:u.created_at});
require("./features.js")(app,db,auth);require("./academics.js")(app,db,auth);require("./extra.js")(app,db,auth);

app.post("/api/login",limit,(req,res)=>{
  const{email,password,role}=req.body||{},u=db.prepare("SELECT * FROM users WHERE email=? OR handle=?").get(String(email||"").toLowerCase().trim(),String(email||"").trim().toUpperCase());
  if(!u||u.role!==role||!bcrypt.compareSync(String(password||""),u.pass))return res.status(401).json({error:"Invalid email, password or role."});
  res.json({token:jwt.sign({id:u.id,role:u.role},SECRET,{expiresIn:"8h"}),user:pub(u)});
});
app.get("/api/me",auth,(req,res)=>res.json(pub(db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id))));
app.get("/api/children",auth,(req,res)=>res.json(req.user.role!=="parent"?[]:db.prepare("SELECT u.id,u.name,u.grade FROM users u JOIN guardians g ON g.student_id=u.id WHERE g.parent_id=?").all(req.user.id)));

app.get("/api/classes",auth,(req,res)=>{
  const{id,role}=req.user;let where="",join="",p=[];
  if(role==="teacher"){where="WHERE c.teacher_id=?";p=[id]}
  else if(role==="student"||role==="parent"){
    let sid=id;
    if(role==="parent"){sid=+req.query.child;if(!db.prepare("SELECT 1 FROM guardians WHERE parent_id=? AND student_id=?").get(id,sid))return res.json([])}
    join="JOIN enroll e ON e.class_id=c.id";where="WHERE e.student_id=?";p=[sid];
  }
  const rows=db.prepare(`SELECT c.*,t.name tname FROM classes c JOIN users t ON t.id=c.teacher_id ${join} ${where} ORDER BY c.weekday,c.start_time`).all(...p);
  res.json(rows.map(r=>({id:r.id,code:r.code,title:r.title,weekday:r.weekday,start:r.start_time,end:r.end_time,room:r.room,sub:(role==="teacher"||role==="admin")?"Cohort: "+r.cohort:"Instructor: "+r.tname})));
});
app.get("/api/people",auth,(req,res)=>{
  const{id,role}=req.user;let rows;
  if(role==="teacher")rows=db.prepare("SELECT DISTINCT u.name,u.grade sub FROM users u JOIN enroll e ON e.student_id=u.id JOIN classes c ON c.id=e.class_id WHERE c.teacher_id=?").all(id);
  else if(role==="student")rows=db.prepare("SELECT DISTINCT t.name,c.title sub FROM users t JOIN classes c ON c.teacher_id=t.id JOIN enroll e ON e.class_id=c.id WHERE e.student_id=?").all(id);
  else if(role==="parent")rows=db.prepare("SELECT DISTINCT t.name,c.title sub FROM users t JOIN classes c ON c.teacher_id=t.id JOIN enroll e ON e.class_id=c.id JOIN guardians g ON g.student_id=e.student_id WHERE g.parent_id=?").all(id);
  else rows=db.prepare("SELECT name,role||(CASE WHEN grade!='' THEN ' · '||grade ELSE '' END) sub FROM users ORDER BY role,name").all();
  res.json(rows);
});
app.get("/api/notifications",auth,(req,res)=>res.json(db.prepare("SELECT text,is_read,created_at FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 50").all(req.user.id)));
app.post("/api/notifications/read",auth,(req,res)=>{db.prepare("UPDATE notifications SET is_read=1 WHERE user_id=?").run(req.user.id);res.json({ok:true})});

const ticket=kind=>(req,res)=>{
  const s=String(req.body.subject||"").trim().slice(0,200),b=String(req.body.body||"").trim().slice(0,5000);
  if(!s||!b)return res.status(400).json({error:"Please fill in every field."});
  const me=db.prepare("SELECT name FROM users WHERE id=?").get(req.user.id);
  db.prepare("INSERT INTO tickets(user_id,kind,subject,body) VALUES(?,?,?,?)").run(req.user.id,kind,s,b);
  const n=db.prepare("INSERT INTO notifications(user_id,text) VALUES(?,?)");
  db.prepare("SELECT id FROM users WHERE role='admin'").all().forEach(a=>n.run(a.id,`New ${kind} from ${me.name}: ${s}`));
  res.json({ok:true});
};
app.post("/api/admin-messages",auth,ticket("message"));
app.post("/api/support",auth,ticket("support request"));
app.get("/api/support",auth,(req,res)=>req.user.role!=="admin"?res.status(403).json({error:"Admins only."}):res.json(db.prepare("SELECT subject,body FROM tickets WHERE status='open' ORDER BY id DESC LIMIT 5").all()));
app.get("/api/stats",auth,(req,res)=>{
  if(req.user.role!=="admin")return res.status(403).json({error:"Admins only."});
  const c=q=>db.prepare(q).get().n;
  res.json([[c("SELECT COUNT(*) n FROM users WHERE role='student'"),"Students"],[c("SELECT COUNT(*) n FROM users WHERE role='teacher'"),"Teachers"],[c(`SELECT COUNT(*) n FROM classes WHERE weekday=${new Date().getDay()}`),"Classes today"],[c("SELECT COUNT(*) n FROM tickets WHERE status='open'"),"Open tickets"]]);
});
app.listen(PORT,()=>console.log(`Neuredo portal running on http://localhost:${PORT}`));
