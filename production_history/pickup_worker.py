"""Separate, disabled-by-default worker for ready-pickup notices."""
import hashlib, hmac, os, time
from email_delivery import Resend, Settings, address, canonical, clean, identifier
from workspace_codec import parse

class PickupError(Exception): pass

def make_email(row, config):
    number=clean(row['job_number'],70,True)
    instructions=clean(row.get('note') or 'Please reply to arrange a pickup time.',240,True)
    first=row['first'] is True
    subject=('Ready for pickup: ' if first else 'Pickup reminder: ')+number
    update=f'Your Custom U order {number} is ready for pickup.' if first else f'A quick reminder that your Custom U order {number} is still ready for pickup.'
    return {'from':config.sender,'to':[address(row['recipient'])],'reply_to':address(config.reply_to),
            'subject':subject,'text':f'Hello,\n\n{update} {instructions}\n\nThank you,\nCustom U'}

class Runner:
    def __init__(self, provider, config, transport):
        self.provider=provider; self.config=config; self.transport=transport

    def call(self, command):
        value=canonical({'command':command,'expires':int(time.time())+80,'live_enabled':True,'test_mode':False})
        sig=hmac.new(bytes.fromhex(self.config.secret),('pickup161\n'+value).encode(),hashlib.sha256).hexdigest()
        raw=self.provider.call('/rest/v1/rpc/custom_u_pickup_worker_161',None,{'payload':{'message':value,'signature':sig}},limit=12000)
        packet=parse(raw)
        if not isinstance(packet,dict) or packet.get('error'):raise PickupError(packet.get('error','INVALID_RESPONSE') if isinstance(packet,dict) else 'INVALID_RESPONSE')
        return packet

    def run(self, limit=15):
        if os.getenv('CUSTOMU_PICKUP_LIVE_ENABLED')!='1' or self.config.test_mode or not self.config.ready:
            return {'enabled':False,'attempts':0}
        attempts=0
        for _ in range(min(max(limit,0),30)):
            packet=self.call({'op':'claim'})
            if not packet.get('delivery'):break
            row=packet['delivery']; ident=identifier(row['claim_id'])
            try:body=make_email(row,self.config)
            except (KeyError,TypeError,ValueError):
                self.call({'op':'settle','id':ident,'state':'rejected'});continue
            if self.call({'op':'check','id':ident}).get('allowed') is not True:
                self.call({'op':'settle','id':ident,'state':'rejected'});continue
            # A provider time-out is not an invitation to resend. This claim is durable.
            try: state, provider_id, reason=self.transport._post(body,'customu-pickup-161/'+ident,15)
            except Exception: state='uncertain'
            if state not in ('accepted','rejected','uncertain'):state='uncertain'
            if self.call({'op':'settle','id':ident,'state':state}).get('settled') is not True:
                raise PickupError('SETTLEMENT_UNCONFIRMED')
            attempts+=1
        return {'enabled':True,'attempts':attempts}

def main():
    if os.getenv('CUSTOMU_PICKUP_LIVE_ENABLED')!='1' or os.getenv('CUSTOMU_EMAIL_TEST_MODE','1')!='0':
        print('PICKUP_LIVE_DISABLED');return 0
    try:
        from production_app import Supabase
        config=Settings()
        result=Runner(Supabase(os.getenv('CUSTOMU_PRODUCTION_PUBLISHABLE_KEY','')),config,Resend(config.api_key)).run()
        print('Pickup run:',canonical(result));return 0
    except Exception:
        print('PICKUP_RUN_FAILED: review in-flight notices; do not automatically resend.');return 1

if __name__=='__main__':raise SystemExit(main())
