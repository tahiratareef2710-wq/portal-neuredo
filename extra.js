// extra.js – NEW file. Place next to server.js. Adds the endpoints the new screens need.
module.exports=(app,db,auth)=>{
const bcrypt=require("bcryptjs"),crypto=require("crypto");
for(const q of["ALTER TABLE tickets ADD COLUMN meta TEXT DEFAULT '{}'","ALTER TABLE notifications ADD COLUMN kind TEXT DEFAULT 'Admin'"])try{db.exec(q)}catch{}
const clip=(s,n)=>String(s||"").trim().slice(0,n),all=(s,...a)=>db.prepare(s).all(...a);
const only=(...r)=>(req,res,next)=>r.includes(req.user.role)?next():res.status(403).json({error:"Not allowed for your role."});
const notify=(uid,text,kind)=>db.prepare("INSERT INTO notifications(user_id,text,kind) VALUES(?,?,?)").run(uid,text,kind);

// Message Admins + Contact Support (these replace the simple versions in server.js)
const ticket=(kind,fields)=>(req,res)=>{
  const s=clip(req.body.subject,200),b=clip(req.body.body,1200);
  if(!s||!b)return res.status(400).json({error:"Please fill in the subject and message."});
  const meta={file:clip(req.body.file,120)};fields.forEach(f=>meta[f]=clip(req.body[f],60));
  const id=db.prepare("INSERT INTO tickets(user_id,kind,subject,body,meta) VALUES(?,?,?,?,?)").run(req.user.id,kind,s,b,JSON.stringify(meta)).lastInsertRowid,ref="NR-"+String(id).padStart(5,"0");
  const me=db.prepare("SELECT name FROM users WHERE id=?").get(req.user.id);
  all("SELECT id FROM users WHERE role='admin'").forEach(a=>notify(a.id,`New ${kind} from ${me.name}: ${s}`,"Messages"));
  notify(req.user.id,`Your ${kind} “${s}” was received (ticket ${ref}).`,"Admin");
  res.json({ok:true,ticket:ref});
};
app.post("/api/admin-messages",auth,ticket("message",["department","priority"]));
app.post("/api/support",auth,ticket("support request",["category","impact"]));
app.get("/api/my-tickets",auth,(req,res)=>res.json(all("SELECT id,kind,subject,status,created_at FROM tickets WHERE user_id=? ORDER BY id DESC",req.user.id)));
app.get("/api/notifications",auth,(req,res)=>res.json(all("SELECT id,text,kind,is_read,created_at FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 100",req.user.id)));

// One directory endpoint: admin = all users, teacher = my students, student/parent = my teachers
app.get("/api/directory",auth,(req,res)=>{
  const{id,role}=req.user,q="%"+clip(req.query.q,60).toLowerCase()+"%",page=Math.max(1,+req.query.page||1),size=6;let sql,args;
  if(role==="admin"){const r=clip(req.query.role,20);sql=`SELECT id,name,email,role,grade sub FROM users WHERE lower(name||email) LIKE ?${r?" AND role=?":""} ORDER BY role,name`;args=r?[q,r]:[q]}
  else if(role==="teacher"){sql="SELECT u.id,u.name,u.email,'student' role,u.grade sub,group_concat(DISTINCT c.code) courses FROM users u JOIN enroll e ON e.student_id=u.id JOIN classes c ON c.id=e.class_id WHERE c.teacher_id=? AND lower(u.name||u.email) LIKE ? GROUP BY u.id ORDER BY u.name";args=[id,q]}
  else{const who=role==="student"?"e.student_id=?":"e.student_id IN (SELECT student_id FROM guardians WHERE parent_id=?)";
    sql=`SELECT t.id,t.name,t.email,'teacher' role,group_concat(DISTINCT c.code||' · '||c.title) sub FROM users t JOIN classes c ON c.teacher_id=t.id JOIN enroll e ON e.class_id=c.id WHERE ${who} AND lower(t.name||t.email) LIKE ? GROUP BY t.id ORDER BY t.name`;args=[id,q]}
  const total=db.prepare(`SELECT COUNT(*) n FROM (${sql})`).get(...args).n,rows=db.prepare(sql+" LIMIT ? OFFSET ?").all(...args,size,(page-1)*size);
  const counts=role==="admin"?Object.fromEntries(all("SELECT role,COUNT(*) n FROM users GROUP BY role").map(r=>[r.role,r.n])):null;
  res.json({rows,total,page,size,counts});
});
// Admin: invite a new user (returns a one-time temporary password)
app.post("/api/users",auth,only("admin"),(req,res)=>{
  const name=clip(req.body.name,80),email=clip(req.body.email,120).toLowerCase(),role=clip(req.body.role,10),grade=clip(req.body.grade,60);
  if(!name||!/^\S+@\S+\.\S+$/.test(email)||!["student","teacher","parent","admin"].includes(role))return res.status(400).json({error:"Enter a name, a valid email and a role."});
  if(db.prepare("SELECT 1 FROM users WHERE email=?").get(email))return res.status(409).json({error:"That email already exists."});
  const temp=crypto.randomBytes(5).toString("hex");
  db.prepare("INSERT INTO users(name,email,pass,role,grade) VALUES(?,?,?,?,?)").run(name,email,bcrypt.hashSync(temp,10),role,grade);
  res.json({ok:true,tempPassword:temp});
});
// Profile data per role, edit name, change password
app.get("/api/profile",auth,(req,res)=>{
  const{id,role}=req.user,u=db.prepare("SELECT id,name,email,role,grade,created_at FROM users WHERE id=?").get(id),x={};
  if(role==="student"){x.advisor=all("SELECT DISTINCT t.name FROM users t JOIN classes c ON c.teacher_id=t.id JOIN enroll e ON e.class_id=c.id WHERE e.student_id=? LIMIT 1",id)[0];x.courses=all("SELECT DISTINCT c.code,c.title FROM classes c JOIN enroll e ON e.class_id=c.id WHERE e.student_id=?",id)}
  if(role==="teacher"){x.courses=all("SELECT code,title,MIN(cohort) cohort,MIN(room) room FROM classes WHERE teacher_id=? GROUP BY code",id);x.students=db.prepare("SELECT COUNT(DISTINCT e.student_id) n FROM enroll e JOIN classes c ON c.id=e.class_id WHERE c.teacher_id=?").get(id).n}
  if(role==="parent")x.kids=all("SELECT u.id,u.name,u.grade FROM users u JOIN guardians g ON g.student_id=u.id WHERE g.parent_id=?",id);
  if(role==="admin"){x.counts=Object.fromEntries(all("SELECT role,COUNT(*) n FROM users GROUP BY role").map(r=>[r.role,r.n]));x.activity=all("SELECT subject,kind,created_at FROM tickets ORDER BY id DESC LIMIT 4")}
  res.json({user:u,...x});
});
app.patch("/api/profile",auth,(req,res)=>{const n=clip(req.body.name,80);if(!n)return res.status(400).json({error:"Name can’t be empty."});db.prepare("UPDATE users SET name=? WHERE id=?").run(n,req.user.id);res.json({ok:true})});
app.post("/api/change-password",auth,(req,res)=>{
  const u=db.prepare("SELECT pass FROM users WHERE id=?").get(req.user.id),n=String(req.body.new||"");
  if(!bcrypt.compareSync(String(req.body.current||""),u.pass))return res.status(400).json({error:"Your current password is wrong."});
  if(n.length<8)return res.status(400).json({error:"New password must be at least 8 characters."});
  db.prepare("UPDATE users SET pass=? WHERE id=?").run(bcrypt.hashSync(n,10),req.user.id);res.json({ok:true});
});
};
