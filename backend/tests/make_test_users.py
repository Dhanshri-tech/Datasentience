"""Create/refresh Clerk test users (admin, manager, operator, technician) and write tokens + sign-in tickets
to /tmp/ds_auth.json. Run: cd /app/backend && python tests/make_test_users.py"""

import json
import os
import urllib.error
import urllib.request

from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv("/app/backend/.env")
SK = os.environ["CLERK_SECRET_KEY"]
USERS = [("admin", "ds-admin+clerk_test@example.com", "Ada Admin"), ("manager", "ds-manager+clerk_test@example.com", "Max Manager"),
         ("operator", "ds-operator+clerk_test@example.com", "Olive Operator"), ("technician", "ds-tech+clerk_test@example.com", "Theo Technician")]
PASSWORD = "DsTest-pass-12345!"


def bapi(path, body=None, method="POST"):
    req = urllib.request.Request("https://api.clerk.com/v1" + path, data=json.dumps(body).encode() if body is not None else None, method=method,
                                 headers={"Authorization": "Bearer " + SK, "Content-Type": "application/json", "User-Agent": "emergent-test"})
    return json.load(urllib.request.urlopen(req))


db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
out = {}
for role, email, name in USERS:
    found = bapi(f"/users?email_address={urllib.request.quote(email)}", method="GET")
    if found:
        user = found[0]
    else:
        first, last = name.split(" ")
        user = bapi("/users", {"email_address": [email], "password": PASSWORD, "skip_password_checks": True, "first_name": first, "last_name": last})
    db.users.update_one({"user_id": user["id"]}, {"$set": {"role": role, "env": "preview", "email": email, "name": name},
                                                  "$setOnInsert": {"created_at": "2026-01-01T00:00:00+00:00"}}, upsert=True)
    session = bapi("/sessions", {"user_id": user["id"]})
    token = bapi(f"/sessions/{session['id']}/tokens", {"expires_in_seconds": 3600})["jwt"]
    ticket = bapi("/sign_in_tokens", {"user_id": user["id"], "expires_in_seconds": 3600})["token"]
    out[role] = {"email": email, "user_id": user["id"], "token": token, "ticket": ticket}
json.dump(out, open("/tmp/ds_auth.json", "w"))
print("ok", ", ".join(f"{r}={v['email']}" for r, v in out.items()))
