CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,actor INTEGER,target INTEGER,type TEXT,delta INTEGER,reason TEXT,ticket_id INTEGER,created REAL);
CREATE TABLE IF NOT EXISTS ai_office_jobs(id TEXT PRIMARY KEY,actor INTEGER NOT NULL,payload TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'pending',created REAL NOT NULL,expires REAL NOT NULL,result TEXT);
CREATE TABLE IF NOT EXISTS auth_attempts(phone TEXT PRIMARY KEY,attempts INTEGER NOT NULL,reset_at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS blocks(user_id INTEGER,target INTEGER,PRIMARY KEY(user_id,target));
CREATE TABLE IF NOT EXISTS comments(id INTEGER PRIMARY KEY,post_id INTEGER,user_id INTEGER,body TEXT,created REAL, parent_id INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS friendships(id INTEGER PRIMARY KEY,requester INTEGER NOT NULL,target INTEGER NOT NULL,message TEXT DEFAULT '',want_id INTEGER DEFAULT 0,status TEXT DEFAULT 'pending',created REAL,decided REAL,UNIQUE(requester,target));
CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY,order_id INTEGER,kind TEXT,amount INTEGER,created REAL,UNIQUE(order_id,kind));
CREATE TABLE IF NOT EXISTS members(room_id INTEGER,user_id INTEGER,muted INTEGER DEFAULT 0,role TEXT DEFAULT 'member', last_read_id INTEGER DEFAULT 0,PRIMARY KEY(room_id,user_id));
CREATE TABLE IF NOT EXISTS message_hides(user_id INTEGER,message_id INTEGER,created REAL,PRIMARY KEY(user_id,message_id));
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY,room_id INTEGER,user_id INTEGER,body TEXT,created REAL,request_key TEXT,removed INTEGER DEFAULT 0, moderation TEXT,UNIQUE(user_id,room_id,request_key));
CREATE TABLE IF NOT EXISTS nominations(id INTEGER PRIMARY KEY,user_id INTEGER,room_id INTEGER,reason TEXT,status TEXT DEFAULT 'pending',created REAL);
CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY,user_id INTEGER,kind TEXT,order_id INTEGER,ticket_id INTEGER,body TEXT,read_at REAL,created REAL, post_id INTEGER);
CREATE TABLE IF NOT EXISTS offers(id INTEGER PRIMARY KEY,product_id INTEGER,buyer_id INTEGER,amount INTEGER,status TEXT DEFAULT 'pending',created REAL, accepted_at REAL);
CREATE TABLE IF NOT EXISTS order_changes(id INTEGER PRIMARY KEY,order_id INTEGER,proposer INTEGER,appointment REAL,address TEXT,status TEXT DEFAULT 'pending',created REAL);
CREATE TABLE IF NOT EXISTS order_notes(id INTEGER PRIMARY KEY,order_id INTEGER,user_id INTEGER,body TEXT,created REAL);
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY,buyer_id INTEGER,seller_id INTEGER,items TEXT,subtotal INTEGER,delivery_fee INTEGER,total INTEGER,delivery TEXT,address TEXT,appointment REAL,status TEXT,created REAL,paid_at REAL,delivered_at REAL,handover_at REAL,completed_at REAL,request_key TEXT,schedule_confirmed INTEGER DEFAULT 0, want_id INTEGER,UNIQUE(buyer_id,request_key));
CREATE TABLE IF NOT EXISTS otp(phone TEXT PRIMARY KEY,digest TEXT,expires REAL,attempts INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS password_credentials(user_id INTEGER PRIMARY KEY,salt TEXT NOT NULL,digest TEXT NOT NULL,rounds INTEGER NOT NULL,recovery_digest TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS posts(id INTEGER PRIMARY KEY,user_id INTEGER,topic TEXT,body TEXT,created REAL, moderation TEXT, removed INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY,seller_id INTEGER,title TEXT,category TEXT,price INTEGER,delivery_fee INTEGER,delivery TEXT,region TEXT,status TEXT DEFAULT 'available',data TEXT,created REAL, promoted_until REAL DEFAULT 0, delisted_by INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS reactions(user_id INTEGER,product_id INTEGER,kind TEXT,PRIMARY KEY(user_id,product_id,kind));
CREATE TABLE IF NOT EXISTS reviews(id INTEGER PRIMARY KEY,order_id INTEGER,user_id INTEGER,rating INTEGER,body TEXT,created REAL,UNIQUE(order_id,user_id));
CREATE TABLE IF NOT EXISTS rooms(id INTEGER PRIMARY KEY,kind TEXT,name TEXT,college TEXT DEFAULT '',sequence INTEGER DEFAULT 1,pair TEXT UNIQUE, support INTEGER DEFAULT 0, assignee INTEGER DEFAULT 0, ticket_id INTEGER DEFAULT 0, support_status TEXT DEFAULT 'open', support_closed_at REAL DEFAULT 0, support_closed_by TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS room_pins(user_id INTEGER,room_id INTEGER,pinned_at REAL,PRIMARY KEY(user_id,room_id));
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id INTEGER,expires REAL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
-- 桌宠偏好：换设备、换浏览器之后形象和大小还跟着人走。
-- 自定义形象存 R2，这里只记 /media/pet_xxx 的地址。
CREATE TABLE IF NOT EXISTS pet_prefs(
  user_id INTEGER PRIMARY KEY,
  skin TEXT NOT NULL DEFAULT 'daqiao',
  scale REAL NOT NULL DEFAULT 1,
  hidden INTEGER NOT NULL DEFAULT 0,
  life INTEGER NOT NULL DEFAULT 1,
  custom_url TEXT,
  custom_w INTEGER NOT NULL DEFAULT 0,
  custom_h INTEGER NOT NULL DEFAULT 0,
  updated_at REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS ticket_messages(id INTEGER PRIMARY KEY,ticket_id INTEGER,user_id INTEGER,body TEXT,internal INTEGER DEFAULT 0,created REAL);
CREATE TABLE IF NOT EXISTS tickets(id INTEGER PRIMARY KEY,user_id INTEGER,order_id INTEGER,product_id INTEGER,type TEXT,subject TEXT,body TEXT,status TEXT DEFAULT 'open',assignee INTEGER,outcome TEXT,reason TEXT,created REAL);
CREATE TABLE IF NOT EXISTS uploads(id TEXT PRIMARY KEY,user_id INTEGER,path TEXT,digest TEXT,angle TEXT,private INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS user_avatar_uploads(
            upload_id TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL,
            path TEXT NOT NULL,
            digest TEXT NOT NULL,
            created_at REAL NOT NULL
        );
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,phone TEXT UNIQUE,nickname TEXT NOT NULL,college TEXT DEFAULT '计算机工程学院',major TEXT DEFAULT '',education TEXT DEFAULT '本科',bio TEXT DEFAULT '',role TEXT DEFAULT 'user',score INTEGER DEFAULT 100 CHECK(score BETWEEN 0 AND 100), status TEXT DEFAULT 'active', last_login REAL DEFAULT 0, degree_level TEXT NOT NULL DEFAULT 'unspecified', study_status TEXT NOT NULL DEFAULT 'unspecified', profile_version INTEGER NOT NULL DEFAULT 0, avatar_upload_id TEXT, grade TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS wants(id INTEGER PRIMARY KEY,user_id INTEGER,keyword TEXT,budget INTEGER,description TEXT,status TEXT DEFAULT 'open',created REAL);
CREATE INDEX IF NOT EXISTS user_avatar_uploads_owner ON user_avatar_uploads(user_id);

-- AI 客服每日额度与 2 秒限速（Cloudflare 侧）
CREATE TABLE IF NOT EXISTS ai_usage(user_id INTEGER,day TEXT,count INTEGER DEFAULT 0,last_at REAL DEFAULT 0,PRIMARY KEY(user_id,day));

-- AI 客服开关与每日额度（管理员/开发者在后台调整）
CREATE TABLE IF NOT EXISTS ai_settings(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER DEFAULT 1,daily_limit INTEGER DEFAULT 30,staff_daily_limit INTEGER DEFAULT 100,updated_by INTEGER DEFAULT 0,updated_at REAL DEFAULT 0);

-- 首批优化新增（与本地 SQLite/MySQL 同结构的 D1 表；CF 侧新业务 API 暂未启用，仅同步数据模型与备份清单）
CREATE TABLE IF NOT EXISTS after_sales_cases(id INTEGER PRIMARY KEY AUTOINCREMENT,order_id INTEGER NOT NULL,user_id INTEGER NOT NULL,kind TEXT NOT NULL,reason TEXT NOT NULL,description TEXT DEFAULT '',evidence TEXT DEFAULT '[]',status TEXT DEFAULT 'pending',amount INTEGER NOT NULL,return_tracking TEXT DEFAULT '',return_note TEXT DEFAULT '',review_note TEXT DEFAULT '',refund_ref TEXT DEFAULT '',created REAL,updated REAL);
CREATE TABLE IF NOT EXISTS after_sales_events(id INTEGER PRIMARY KEY AUTOINCREMENT,case_id INTEGER NOT NULL,actor INTEGER,actor_role TEXT DEFAULT '',verb TEXT NOT NULL,note TEXT DEFAULT '',created REAL);
CREATE TABLE IF NOT EXISTS coupon_templates(id INTEGER PRIMARY KEY AUTOINCREMENT,title TEXT NOT NULL,description TEXT DEFAULT '',kind TEXT NOT NULL,discount_value INTEGER NOT NULL,min_spend INTEGER DEFAULT 0,total_stock INTEGER NOT NULL,claimed_count INTEGER DEFAULT 0,used_count INTEGER DEFAULT 0,per_user_limit INTEGER DEFAULT 1,valid_from REAL DEFAULT 0,valid_until REAL DEFAULT 0,active INTEGER DEFAULT 1,created_by INTEGER DEFAULT 0,created_at REAL DEFAULT 0);
CREATE TABLE IF NOT EXISTS coupon_grants(id INTEGER PRIMARY KEY AUTOINCREMENT,template_id INTEGER NOT NULL,user_id INTEGER NOT NULL,status TEXT DEFAULT 'unused',claimed_at REAL,used_at REAL,order_id INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS order_coupons(order_id INTEGER PRIMARY KEY,grant_id INTEGER NOT NULL,template_id INTEGER NOT NULL,user_id INTEGER NOT NULL,discount INTEGER NOT NULL,created REAL);
CREATE TABLE IF NOT EXISTS ai_tool_calls(id INTEGER PRIMARY KEY AUTOINCREMENT,actor INTEGER,tool TEXT,module TEXT,risk TEXT,args_summary TEXT,status TEXT,token_ref TEXT DEFAULT '',idempotency_key TEXT DEFAULT '',result_summary TEXT DEFAULT '',created REAL,confirmed_at REAL,executed_at REAL);
