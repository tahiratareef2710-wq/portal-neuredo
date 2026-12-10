// academics.js – assignments (create/submit/grade), attendance, progress reports
module.exports=(app,db,auth)=>{
const run=(s,...a)=>db.prepare(s).run(...a),all=(s,...a)=>db.prepare(s).all(...a),one=(s,...a)=>db.prepare(s).get(...a),clip=(s,n)=>String(s||"").trim().slice(0,n);
db.exec(`CREATE TABLE IF NOT EXISTS assignments(id INTEGER PRIMARY KEY,class_id INT,title TEXT,detail TEXT,due TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS submissions(assignment_id INT,student_id INT,body TEXT,submitted_at TEXT DEFAULT CURRENT_TIMESTAMP,grade REAL,feedback TEXT DEFAULT '',PRIMARY KEY(assignment_id,student_id));
CREATE TABLE IF NOT EXISTS attendance(class_id INT,student_id INT,date TEXT,status TEXT,PRIMARY KEY(class_id,student_id,date));`);
const D=/^\d{4}-\d\d-\d\d$/,notify=(i,t)=>run("INSERT INTO notifications(user_id,text) VALUES(?,?)",i,t),bad=(res,m,c=400)=>res.status(c).json({error:m});
const sid=req=>{const u=req.user;if(u.role==="student")return u.id;if(u.role==="parent"){const c=+req.query.child;return one("SELECT 1 FROM guardians WHERE parent_id=? AND student_id=?",u.id,c)?c:null}return null};
const T=(req,res,next)=>req.user.role==="teacher"?next():bad(res,"Teachers only.",403);
const mineA=(req,res)=>{const a=one("SELECT a.* FROM assignments a JOIN classes c ON c.id=a.class_id WHERE a.id=? AND c.teacher_id=?",req.params.id,req.user.id);if(!a)bad(res,"Assignment not found.",404);return a};
app.get("/api/assignments",auth,(req,res)=>{const u=req.user;
  if(u.role==="teacher")return res.json(all("SELECT a.*,c.code,c.title ctitle,(SELECT COUNT(*) FROM submissions s WHERE s.assignment_id=a.id) subs,(SELECT COUNT(*) FROM enroll e WHERE e.class_id=a.class_id) total FROM assignments a JOIN classes c ON c.id=a.class_id WHERE c.teacher_id=? ORDER BY a.due",u.id));
  const s=sid(req);if(!s)return res.json([]);
  res.json(all("SELECT a.*,c.code,c.title ctitle,s.body,s.grade,s.feedback,s.submitted_at FROM assignments a JOIN classes c ON c.id=a.class_id JOIN enroll e ON e.class_id=a.class_id AND e.student_id=? LEFT JOIN submissions s ON s.assignment_id=a.id AND s.student_id=? ORDER BY a.due",s,s))});
app.post("/api/assignments",auth,T,(req,res)=>{const b=req.body,t=clip(b.title,120),d=clip(b.detail,2000);
  if(!t||!D.test(b.due||""))return bad(res,"Add a title and a due date.");
  if(!one("SELECT 1 FROM classes WHERE id=? AND teacher_id=?",+b.class_id,req.user.id))return bad(res,"Choose one of your classes.",403);
  const id=run("INSERT INTO assignments(class_id,title,detail,due) VALUES(?,?,?,?)",+b.class_id,t,d,b.due).lastInsertRowid;
  all("SELECT student_id i FROM enroll WHERE class_id=?",+b.class_id).forEach(r=>notify(r.i,`New assignment “${t}”, due ${b.due}.`));res.json({ok:true,id})});
app.patch("/api/assignments/:id",auth,T,(req,res)=>{const a=mineA(req,res);if(!a)return;const t=clip(req.body.title,120),d=clip(req.body.detail,2000);
  if(!t||!D.test(req.body.due||""))return bad(res,"Add a title and a due date.");run("UPDATE assignments SET title=?,detail=?,due=? WHERE id=?",t,d,req.body.due,a.id);res.json({ok:true})});
app.delete("/api/assignments/:id",auth,T,(req,res)=>{const a=mineA(req,res);if(!a)return;run("DELETE FROM submissions WHERE assignment_id=?",a.id);run("DELETE FROM assignments WHERE id=?",a.id);res.json({ok:true})});
app.post("/api/assignments/:id/submit",auth,(req,res)=>{const u=req.user,b=clip(req.body.body,4000);if(u.role!=="student")return bad(res,"Only students can submit.",403);
  const a=one("SELECT a.*,c.teacher_id FROM assignments a JOIN enroll e ON e.class_id=a.class_id AND e.student_id=? JOIN classes c ON c.id=a.class_id WHERE a.id=?",u.id,req.params.id);
  if(!a)return bad(res,"Assignment not found.",404);if(!b)return bad(res,"Write your answer or paste a link.");
  if(one("SELECT 1 FROM submissions WHERE assignment_id=? AND student_id=? AND grade IS NOT NULL",a.id,u.id))return bad(res,"This work is already graded.",409);
  run("INSERT INTO submissions(assignment_id,student_id,body) VALUES(?,?,?) ON CONFLICT(assignment_id,student_id) DO UPDATE SET body=excluded.body,submitted_at=CURRENT_TIMESTAMP",a.id,u.id,b);
  notify(a.teacher_id,`${u.name} submitted “${a.title}”.`);res.json({ok:true})});
app.get("/api/assignments/:id/submissions",auth,T,(req,res)=>{const a=mineA(req,res);if(!a)return;
  res.json(all("SELECT u.id,u.name,s.body,s.grade,s.feedback,s.submitted_at FROM enroll e JOIN users u ON u.id=e.student_id LEFT JOIN submissions s ON s.assignment_id=? AND s.student_id=u.id WHERE e.class_id=? ORDER BY u.name",a.id,a.class_id))});
app.post("/api/assignments/:id/grade",auth,T,(req,res)=>{const a=mineA(req,res);if(!a)return;const g=Number(req.body.grade),s=+req.body.student_id;
  if(!(g>=0&&g<=100)||req.body.grade===""||req.body.grade==null)return bad(res,"Grade must be between 0 and 100.");
  if(!one("SELECT 1 FROM submissions WHERE assignment_id=? AND student_id=?",a.id,s))return bad(res,"This student has not submitted yet.");
  run("UPDATE submissions SET grade=?,feedback=? WHERE assignment_id=? AND student_id=?",g,clip(req.body.feedback,1000),a.id,s);notify(s,`“${a.title}” was graded: ${g}%.`);res.json({ok:true})});
// attendance
const STAT=["present","late","absent","excused"];
app.get("/api/attendance/roster",auth,T,(req,res)=>{const c=+req.query.class_id;if(!one("SELECT 1 FROM classes WHERE id=? AND teacher_id=?",c,req.user.id))return bad(res,"Choose one of your classes.",403);
  if(!D.test(req.query.date||""))return bad(res,"Pick a date.");
  res.json(all("SELECT u.id,u.name,t.status FROM enroll e JOIN users u ON u.id=e.student_id LEFT JOIN attendance t ON t.class_id=e.class_id AND t.student_id=u.id AND t.date=? WHERE e.class_id=? ORDER BY u.name",req.query.date,c))});
app.post("/api/attendance",auth,T,(req,res)=>{const{class_id,date,records}=req.body;if(!one("SELECT 1 FROM classes WHERE id=? AND teacher_id=?",+class_id,req.user.id))return bad(res,"Choose one of your classes.",403);
  if(!D.test(date||"")||!Array.isArray(records))return bad(res,"Pick a date.");
  const ins=db.prepare("INSERT OR REPLACE INTO attendance VALUES(?,?,?,?)");
  db.transaction(()=>records.forEach(r=>{if(STAT.includes(r.status)&&one("SELECT 1 FROM enroll WHERE class_id=? AND student_id=?",+class_id,+r.student_id))ins.run(+class_id,+r.student_id,date,r.status)}))();res.json({ok:true})});
app.get("/api/attendance",auth,(req,res)=>{const s=sid(req);if(!s)return res.json({summary:[],recent:[]});
  res.json({summary:all("SELECT c.code,c.title,COALESCE(SUM(t.status='present'),0) present,COALESCE(SUM(t.status='late'),0) late,COALESCE(SUM(t.status='absent'),0) absent,COALESCE(SUM(t.status='excused'),0) excused,COUNT(t.status) total FROM classes c JOIN enroll e ON e.class_id=c.id AND e.student_id=? LEFT JOIN attendance t ON t.class_id=c.id AND t.student_id=e.student_id GROUP BY c.id ORDER BY c.code",s),
    recent:all("SELECT t.date,t.status,c.code FROM attendance t JOIN classes c ON c.id=t.class_id WHERE t.student_id=? ORDER BY t.date DESC LIMIT 12",s)})});
// progress
app.get("/api/progress",auth,(req,res)=>{const u=req.user;
  if(u.role==="teacher")return res.json(all("SELECT c.code,c.title,(SELECT AVG(s.grade) FROM submissions s JOIN assignments a ON a.id=s.assignment_id WHERE a.class_id=c.id AND s.grade IS NOT NULL) avg,(SELECT COUNT(*) FROM submissions s JOIN assignments a ON a.id=s.assignment_id WHERE a.class_id=c.id AND s.grade IS NOT NULL) graded,(SELECT COUNT(*) FROM assignments a WHERE a.class_id=c.id) total,(SELECT 100.0*SUM(t.status IN ('present','late'))/COUNT(*) FROM attendance t WHERE t.class_id=c.id) att FROM classes c WHERE c.teacher_id=?",u.id));
  const s=sid(req);if(!s)return res.json([]);
  res.json(all("SELECT c.code,c.title,(SELECT AVG(s.grade) FROM submissions s JOIN assignments a ON a.id=s.assignment_id WHERE a.class_id=c.id AND s.student_id=? AND s.grade IS NOT NULL) avg,(SELECT COUNT(*) FROM submissions s JOIN assignments a ON a.id=s.assignment_id WHERE a.class_id=c.id AND s.student_id=? AND s.grade IS NOT NULL) graded,(SELECT COUNT(*) FROM assignments a WHERE a.class_id=c.id) total,(SELECT 100.0*SUM(t.status IN ('present','late'))/COUNT(*) FROM attendance t WHERE t.class_id=c.id AND t.student_id=?) att FROM classes c JOIN enroll e ON e.class_id=c.id AND e.student_id=? ORDER BY c.code",s,s,s,s))});
};
