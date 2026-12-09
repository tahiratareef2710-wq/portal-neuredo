// features.js – messaging, scheduling with availability + conflict checks, rescheduling, profile fields, config.
module.exports=(app,db,auth)=>{
const run=(s,...a)=>db.prepare(s).run(...a),all=(s,...a)=>db.prepare(s).all(...a),one=(s,...a)=>db.prepare(s).get(...a),clip=(s,n)=>String(s||"").trim().slice(0,n);
for(const q of["ALTER TABLE users ADD COLUMN phone TEXT DEFAULT ''","ALTER TABLE users ADD COLUMN tz TEXT DEFAULT ''","ALTER TABLE users ADD COLUMN handle TEXT"])try{db.exec(q)}catch{}
db.exec(`UPDATE users SET handle='NR-'||printf('%04d',id) WHERE handle IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uh ON users(handle);
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY,from_id INT,to_id INT,body TEXT,is_read INT DEFAULT 0,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sessions(id INTEGER PRIMARY KEY,teacher_id INT,title TEXT,date TEXT,start_time TEXT,end_time TEXT,room TEXT,created_by INT);
CREATE TABLE IF NOT EXISTS session_students(session_id INT,student_id INT);`);
const notify=(uid,text)=>run("INSERT INTO notifications(user_id,text) VALUES(?,?)",uid,text);
const DATE=/^\d{4}-\d\d-\d\d$/,TIME=/^\d\d:\d\d$/,wd=d=>new Date(d+"T12:00:00").getDay();
// who a user may message / book
const contacts=u=>{
  if(u.role==="admin")return all("SELECT id,name,role,grade sub FROM users WHERE id!=? ORDER BY role,name",u.id);
  if(u.role==="teacher")return all(`SELECT id,name,role,grade sub FROM users WHERE id IN (SELECT e.student_id FROM enroll e JOIN classes c ON c.id=e.class_id WHERE c.teacher_id=?) OR id IN (SELECT g.parent_id FROM guardians g JOIN enroll e ON e.student_id=g.student_id JOIN classes c ON c.id=e.class_id WHERE c.teacher_id=?) ORDER BY role,name`,u.id,u.id);
  const who=u.role==="student"?"e.student_id=?":"e.student_id IN (SELECT student_id FROM guardians WHERE parent_id=?)";
  return all(`SELECT DISTINCT t.id,t.name,t.role,'' sub FROM users t JOIN classes c ON c.teacher_id=t.id JOIN enroll e ON e.class_id=c.id WHERE ${who} ORDER BY t.name`,u.id);
};
const partners=u=>{const s=new Set(contacts(u).map(c=>c.id));all("SELECT DISTINCT CASE WHEN from_id=? THEN to_id ELSE from_id END p FROM messages WHERE from_id=? OR to_id=?",u.id,u.id,u.id).forEach(r=>s.add(r.p));return s};

app.get("/api/config",(req,res)=>res.json({supportEmail:process.env.SUPPORT_EMAIL||"support@neuredo.com"}));
app.get("/api/threads",auth,(req,res)=>{const me=req.user.id;
  res.json([...partners(req.user)].map(id=>{const u=one("SELECT id,name,role FROM users WHERE id=?",id),l=one("SELECT id,body,created_at FROM messages WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?) ORDER BY id DESC LIMIT 1",me,id,id,me);
    return{...u,last:l||null,unread:one("SELECT COUNT(*) n FROM messages WHERE from_id=? AND to_id=? AND is_read=0",id,me).n}}).sort((a,b)=>(b.last?.id||0)-(a.last?.id||0)||a.name.localeCompare(b.name)))});
app.get("/api/messages",auth,(req,res)=>{const me=req.user.id,w=+req.query.with;if(!partners(req.user).has(w))return res.status(403).json({error:"You can't message this person."});
  run("UPDATE messages SET is_read=1 WHERE from_id=? AND to_id=?",w,me);
  res.json(all("SELECT id,from_id,body,created_at FROM (SELECT * FROM messages WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?) ORDER BY id DESC LIMIT 200) ORDER BY id",me,w,w,me))});
app.post("/api/messages",auth,(req,res)=>{const w=+req.body.to,b=clip(req.body.body,2000);
  if(!b)return res.status(400).json({error:"Write a message first."});if(!partners(req.user).has(w))return res.status(403).json({error:"You can't message this person."});
  run("INSERT INTO messages(from_id,to_id,body) VALUES(?,?,?)",req.user.id,w,b);
  if(!one("SELECT 1 FROM notifications WHERE user_id=? AND is_read=0 AND text LIKE ?",w,"New message from "+one("SELECT name FROM users WHERE id=?",req.user.id).name+"%"))notify(w,"New message from "+one("SELECT name FROM users WHERE id=?",req.user.id).name);
  res.json({ok:true})});

// scheduling
const ov=(a,b,c,d)=>a<d&&c<b;
const busy=(uid,role,date,s,e,skip=0)=>{const t=role==="teacher";
  const w=t?all("SELECT start_time a,end_time b FROM classes WHERE teacher_id=? AND weekday=?",uid,wd(date)):all("SELECT c.start_time a,c.end_time b FROM classes c JOIN enroll n ON n.class_id=c.id WHERE n.student_id=? AND c.weekday=?",uid,wd(date));
  const x=t?all("SELECT start_time a,end_time b FROM sessions WHERE teacher_id=? AND date=? AND id!=?",uid,date,skip):all("SELECT s.start_time a,s.end_time b FROM sessions s JOIN session_students t ON t.session_id=s.id WHERE t.student_id=? AND s.date=? AND s.id!=?",uid,date,skip);
  return[...w,...x].some(r=>ov(s,e,r.a,r.b))};
const slot=q=>DATE.test(q.date||"")&&TIME.test(q.start||"")&&TIME.test(q.end||"")&&q.start<q.end;
app.get("/api/availability",auth,(req,res)=>{const u=req.user,q=req.query;
  if(u.role==="admin")return res.status(403).json({error:"Admins can't book sessions."});
  if(!slot(q))return res.status(400).json({error:"Pick a date, then a start time before the end time."});
  const skip=+q.skip||0,t=u.role==="teacher";
  res.json({me:t?busy(u.id,"teacher",q.date,q.start,q.end,skip):false,people:contacts(u).filter(c=>c.role===(t?"student":"teacher")).map(c=>({...c,busy:busy(c.id,c.role,q.date,q.start,q.end,skip)}))})});
const full=r=>({id:r.id,title:r.title,date:r.date,start:r.start_time,end:r.end_time,room:r.room,teacher_id:r.teacher_id,teacher:r.tname,students:all("SELECT u.id,u.name FROM users u JOIN session_students s ON s.student_id=u.id WHERE s.session_id=?",r.id)});
app.get("/api/sessions",auth,(req,res)=>{const u=req.user;let rows;const base="SELECT s.*,t.name tname FROM sessions s JOIN users t ON t.id=s.teacher_id";
  if(u.role==="teacher")rows=all(base+" WHERE s.teacher_id=? ORDER BY date,start_time",u.id);
  else if(u.role==="admin")rows=all(base+" ORDER BY date,start_time");
  else{const sid=u.role==="student"?u.id:+req.query.child;if(u.role==="parent"&&!one("SELECT 1 FROM guardians WHERE parent_id=? AND student_id=?",u.id,sid))return res.json([]);
    rows=all(base+" JOIN session_students x ON x.session_id=s.id WHERE x.student_id=? ORDER BY date,start_time",sid)}
  res.json(rows.map(full))});
const conflicts=(teacher,studs,q,skip=0)=>{if(busy(teacher,"teacher",q.date,q.start,q.end,skip))return"The teacher is busy at that time.";
  const b=studs.find(i=>busy(i,"student",q.date,q.start,q.end,skip));return b?one("SELECT name FROM users WHERE id=?",b).name+" is busy at that time.":null};
app.post("/api/sessions",auth,(req,res)=>{const u=req.user,b=req.body,title=clip(b.title,120),room=clip(b.room,80)||"Google Meet";
  if(u.role==="admin")return res.status(403).json({error:"Admins can't book sessions."});
  if(!title||!slot(b))return res.status(400).json({error:"Add a title, a date, and a start time before the end time."});
  const t=u.role==="teacher",ok=new Set(contacts(u).map(c=>c.id)),w=(b.with||[]).map(Number);let teacher,studs;
  if(t){teacher=u.id;studs=w}else{teacher=w[0];studs=[u.role==="student"?u.id:+b.child];if(u.role==="parent"&&!one("SELECT 1 FROM guardians WHERE parent_id=? AND student_id=?",u.id,studs[0]))return res.status(403).json({error:"Choose one of your children."})}
  if(!studs.length)return res.status(400).json({error:t?"Select at least one student.":"Select a teacher."});
  if(t?!studs.every(i=>ok.has(i)):!ok.has(teacher))return res.status(403).json({error:"You can't schedule with that person."});
  const c=conflicts(teacher,studs,b);if(c)return res.status(409).json({error:c});
  const id=run("INSERT INTO sessions(teacher_id,title,date,start_time,end_time,room,created_by) VALUES(?,?,?,?,?,?,?)",teacher,title,b.date,b.start,b.end,room,u.id).lastInsertRowid;
  studs.forEach(i=>{run("INSERT INTO session_students VALUES(?,?)",id,i);notify(i,`New session “${title}” on ${b.date}, ${b.start}–${b.end}.`)});
  if(!t)notify(teacher,`New session “${title}” booked for ${b.date}, ${b.start}–${b.end}.`);
  res.json({ok:true,id})});
const mine=(req,res)=>{const s=one("SELECT * FROM sessions WHERE id=?",req.params.id);if(!s||s.teacher_id!==req.user.id&&req.user.role!=="admin"){res.status(403).json({error:"Only the teacher can change this session."});return null}return s};
app.patch("/api/sessions/:id",auth,(req,res)=>{const s=mine(req,res);if(!s)return;const q=req.body;
  if(!slot(q))return res.status(400).json({error:"Pick a date, then a start time before the end time."});
  const studs=all("SELECT student_id i FROM session_students WHERE session_id=?",s.id).map(r=>r.i),c=conflicts(s.teacher_id,studs,q,s.id);if(c)return res.status(409).json({error:c});
  run("UPDATE sessions SET date=?,start_time=?,end_time=? WHERE id=?",q.date,q.start,q.end,s.id);
  studs.forEach(i=>notify(i,`“${s.title}” moved to ${q.date}, ${q.start}–${q.end}.`));res.json({ok:true})});
app.delete("/api/sessions/:id",auth,(req,res)=>{const s=mine(req,res);if(!s)return;
  all("SELECT student_id i FROM session_students WHERE session_id=?",s.id).forEach(r=>notify(r.i,`“${s.title}” on ${s.date} was cancelled.`));
  run("DELETE FROM session_students WHERE session_id=?",s.id);run("DELETE FROM sessions WHERE id=?",s.id);res.json({ok:true})});

// profile
app.patch("/api/profile",auth,(req,res)=>{const n=clip(req.body.name,80),p=clip(req.body.phone,30),tz=clip(req.body.tz,60),h=clip(req.body.handle,24).toUpperCase();
  if(!n)return res.status(400).json({error:"Name can’t be empty."});
  if(p&&!/^\+?[\d\s\-()]{6,}$/.test(p))return res.status(400).json({error:"Enter a valid phone number, like +92 300 1234567."});
  if(!/^[A-Z0-9_-]{3,24}$/.test(h))return res.status(400).json({error:"User ID needs 3–24 letters, numbers, - or _."});
  if(one("SELECT 1 FROM users WHERE handle=? AND id!=?",h,req.user.id))return res.status(409).json({error:"That user ID is taken."});
  run("UPDATE users SET name=?,phone=?,tz=?,handle=? WHERE id=?",n,p,tz,h,req.user.id);res.json({ok:true})});
};
