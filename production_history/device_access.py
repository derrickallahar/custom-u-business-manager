"""Approved browser gate for every Business Manager staff session."""
import hashlib
import json
import re
import secrets
from flask import request

COOKIE='__Host-customu_device_115'
MAX_AGE=31536000

def cookie_value():
    value=request.cookies.get(COOKIE,'')
    return value if re.fullmatch(r'[A-Za-z0-9_-]{64}',value) else None

def digest():
    value=cookie_value()
    return hashlib.sha256(value.encode()).hexdigest() if value else None

def mobile(hint=False):
    ua=request.headers.get('User-Agent','')[:1500]
    return hint is True or request.headers.get('Sec-CH-UA-Mobile')=='?1' or bool(re.search(r'Android|iPhone|iPad|iPod|Mobile|Tablet|Windows Phone|IEMobile|Silk/',ua,re.I))

def authorize(provider,rec,me,failure,hint=False):
    if me.get('role')=='admin':return
    if mobile(hint):raise failure('ADMIN_MOBILE_ONLY',403)
    value=digest()
    if not value:raise failure('BROWSER_APPROVAL_COOKIE_MISSING',403)
    if rec.get('device_digest',value)!=value:raise failure('BROWSER_SESSION_CHANGED',401)
    try:
        result=json.loads(provider.call('/rest/v1/rpc/custom_u_hr_115',rec['token'],{'payload':{'op':'device_check','digest':value}},limit=100000))
    except failure as exc:
        if exc.status in (429,500,502,503,504):raise failure('DEVICE_CHECK_UNAVAILABLE',503) from None
        raise
    except (ValueError,TypeError):raise failure('DEVICE_CHECK_UNAVAILABLE',503) from None
    if not isinstance(result,dict) or type(result.get('approved')) is not bool:raise failure('DEVICE_CHECK_UNAVAILABLE',503)
    if not result['approved']:raise failure('APPROVED_COMPUTER_REQUIRED',403)

def retain_cookie(response,*,provision=False):
    """Refresh the same HttpOnly identifier. Only an admin may provision a new one."""
    value=cookie_value()
    if not value and provision:value=secrets.token_urlsafe(48)
    if value:response.set_cookie(COOKIE,value,secure=True,httponly=True,samesite='Strict',max_age=MAX_AGE,path='/')
