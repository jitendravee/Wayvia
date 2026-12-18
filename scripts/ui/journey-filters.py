from playwright.sync_api import sync_playwright
import json,copy,time
from datetime import date,timedelta
# Deterministic service fixtures: no external providers or database writes.
raw={'results':{}}
base={'legs':[{'mode':'train','source':'live','trainNo':'12345','trainName':'Example service','from':'NDLS','to':'KOTA','departure':'23:00','arrival':'01:00','depAbsMin':1380,'arrAbsMin':1500,'runningDays':'1111111','travelTime':'02:00','bookingUrl':None,'availability':{'key':'fixture','category':'AVAILABLE','rawStatus':'AVAILABLE 4','count':4,'rawNums':''},'fare':800,'fareSource':'provider'}],'hasGaps':False,'hasBlockedLeg':False,'routeStops':[]}
import argparse
parser=argparse.ArgumentParser(description='Browser regression checks for contextual journey filters, cards and map. Requires Python Playwright and Chromium.')
parser.add_argument('--base-url',default='http://localhost:3018')
args=parser.parse_args()
requests=[]; results={}
def make_journey(n,mode='train',waitlist=False):
 j=copy.deepcopy(base)
 l=copy.deepcopy(base['legs'][0]);l.update(mode=mode,trainNo=str(12000+n),trainName=f'Example {mode} {n}',fromGeo=None,toGeo=None,boardingPoint=None,alightingPoint=None)
 l.update({'from':'NDLS' if mode=='train' else 'Delhi','to':'KOTA' if mode=='train' else 'Kota','departure':'23:00','arrival':'01:00','depAbsMin':1380,'arrAbsMin':1500})
 l['availability'].update(category='WAITLIST' if waitlist else 'AVAILABLE',rawStatus='WL 2' if waitlist else 'AVAILABLE 4',count=2 if waitlist else 4)
 second=copy.deepcopy(l);second.update({'from':'KOTA' if mode=='train' else 'Kota','to':'BCT' if mode=='train' else 'Mumbai','departure':'02:15','arrival':'09:00','depAbsMin':1575,'arrAbsMin':1980,'trainNo':str(22000+n)})
 j.update(legs=[l,second],modesUsed=[mode],fullyConfirmed=not waitlist,connections=1,totalFare=800+n*100,totalDurationMin=600,gapsMin=[75],routeStops=[],connectionSupport='incomplete')
 return j
def result(req):
 mode=req.get('transport','any');js=[make_journey(n,'bus' if mode=='bus' else 'train') for n in range(6)]
 if mode=='mixed':
  for j in js:
   j['legs'][1]['mode']='bus';j['modesUsed']=['train','bus']
 # Preserve five global available options even on page 2.
 overview=copy.deepcopy(js[:5]);js.append(make_journey(8,waitlist=True))
 page=req.get('page',1)
 if page==2:js=[make_journey(9)]
 out=copy.deepcopy(raw)
 out.update({'from':req['from'],'to':req['to'],'date':req['date'],'travelClass':req.get('travelClass','3A'),'quota':req.get('quota','GN'),'maxConnections':req.get('maxConnections',2),'modesAvailable':['bus'] if mode=='bus' else ['train','bus'],'overviewJourneys':overview,'partial':[],'warnings':[],'pagination':{'page':page,'pageSize':10,'total':12,'totalPages':2},'seatSummary':{'available':6,'rac':0,'waitlist':1,'unknown':0,'unavailable':0,'infeasible':0,'total':7,'checkedAt':'2026-12-18T06:00:00Z'}})
 out['results'].update(all=js,bestOverall=js[0],cheapest=js[0],fastest=js[0],easiest=js[0],mostReliable=js[0],confirmedOnly=js[:6],alternatives=js[1:])
 return out
with sync_playwright() as p:
 browser=p.chromium.launch(headless=True)
 page=browser.new_page(viewport={'width':1440,'height':1100},reduced_motion='reduce');page.set_default_timeout(90000)
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 def intercept(route):
  req=route.request
  if req.url.endswith('/api/v1/session'):return route.fulfill(json={'ok':True})
  if req.method=='POST' and req.url.endswith('/api/v1/journey-searches'):
   data=req.post_data_json;requests.append(data);i=str(len(requests));results[i]=result(data)
   return route.fulfill(json={'id':i,'eventsUrl':f'/api/v1/journey-searches/{i}/events'})
  if '/journey-searches/' in req.url and req.url.endswith('/events'):
   i=req.url.split('/')[-2]
   return route.fulfill(content_type='text/event-stream',body='data: '+json.dumps({'complete':True,'result':results[i]})+'\n\n')
  if '/api/journey/details' in req.url:return route.fulfill(json={'connections':[],'stops':[],'status':'partial','generatedAt':'2026-12-18T06:00:00Z','boardingBufferMin':30,'notice':''})
  if '/api/' in req.url:return route.fulfill(json={})
  route.continue_()
 page.route('**/api/**',intercept)
 page.goto(args.base_url.rstrip('/')+f'/journey-planner?from=NDLS&to=BCT&date={(date.today()+timedelta(days=2)).isoformat()}&transport=train',wait_until='domcontentloaded')
 try:
  page.locator('#journey-card-1').wait_for()
 except Exception:
  print('Browser errors:',errors,'Search requests:',len(requests),flush=True)
  raise
 assert len(requests)==1,('initial response must hydrate without another search',len(requests))
 group=page.get_by_role('group',name='Journey transport')
 page.get_by_role('button',name='Train filters',exact=True).click()
 panel=page.get_by_role('region',name='Train filters')
 panel.get_by_label('Intercity departure · IST').select_option('night')
 page.wait_for_function("!document.querySelector('.wv-refresh').disabled")
 panel.get_by_label('Intercity arrival · IST').select_option('morning')
 page.wait_for_function("!document.querySelector('.wv-refresh').disabled")
 panel.get_by_label('Available seats on every service',exact=False).check()
 page.wait_for_function("!document.querySelector('.wv-refresh').disabled")
 panel.get_by_label('Maximum intercity fare · ₹',exact=True).fill('2500')
 panel.get_by_label('Maximum intercity fare · ₹',exact=True).press('Tab')
 page.wait_for_function("!document.querySelector('.wv-refresh').disabled")
 panel.get_by_label('Maximum intercity duration · hours',exact=True).fill('12')
 panel.get_by_label('Maximum intercity duration · hours',exact=True).press('Tab')
 page.wait_for_function("!document.querySelector('.wv-refresh').disabled")
 panel.get_by_role('button',name='SL · Sleeper',exact=True).click()
 page.wait_for_function("!document.querySelector('.wv-refresh').disabled")
 sleeper_start=len(requests)-1
 assert requests[-1]['travelClass']=='SL',requests[-1]
 assert requests[-1]['transport']=='train'
 assert requests[-1]['departure']=='night'
 assert requests[-1]['arrival']=='morning'
 assert requests[-1]['confirmedOnly']==True
 assert requests[-1]['maxFare']==2500
 assert requests[-1]['maxDuration']==720
 assert group.get_by_role('button',name='Train',exact=True).get_attribute('aria-pressed')=='true'
 assert panel.get_by_role('button',name='SL · Sleeper').get_attribute('aria-pressed')=='true'
 page.wait_for_url('**class=SL**')
 panel.get_by_role('button',name='Ladies',exact=True).click()
 page.wait_for_function("!document.querySelector('.wv-refresh').disabled")
 assert requests[-1]['quota']=='LD'
 assert requests[-1]['transport']=='train'
 panel.scroll_into_view_if_needed();page.screenshot(path='/tmp/wayvaya-filters-panel-desktop.png',full_page=False)
 assert 'Kota' in page.locator('#journey-card-1').inner_text()
 assert '1h 15m wait' in page.locator('#journey-card-1').inner_text()
 comparison=page.get_by_role('region',name='Available journey route comparison')
 assert comparison.locator('.wv-comparison-options button').count()==5
 comparison.locator('.wv-comparison-options button').nth(2).click()
 assert page.locator('#journey-card-3').get_attribute('class').find('is-selected')>=0
 assert comparison.locator('.leaflet-container').count()==1
 group.get_by_role('button',name='Bus',exact=True).click()
 page.wait_for_function("!document.querySelector('.wv-refresh').disabled")
 panel=page.get_by_role('region',name='Bus filters')
 assert panel.get_by_role('group',name='Train class').count()==0
 assert page.get_by_role('region',name='Selected journey details').get_by_text('Bus services',exact=False).count()>0
 assert comparison.locator('.leaflet-container').count()==0,'no false bus coordinates'
 group.get_by_role('button',name='Train',exact=True).click()
 page.wait_for_function("!document.querySelector('.wv-refresh').disabled")
 panel=page.get_by_role('region',name='Train filters')
 assert panel.get_by_role('button',name='SL · Sleeper').get_attribute('aria-pressed')=='true'
 panel.get_by_role('button',name='Reset filters',exact=True).click()
 page.wait_for_function("!document.querySelector('.wv-refresh').disabled")
 assert group.get_by_role('button',name='Train',exact=True).get_attribute('aria-pressed')=='true'
 assert panel.get_by_role('button',name='SL · Sleeper').get_attribute('aria-pressed')=='true'
 panel.get_by_label('Changes between services').select_option('direct')
 page.wait_for_function("!document.querySelector('.wv-refresh').disabled")
 group.get_by_role('button',name='Train + bus',exact=True).click()
 page.wait_for_function("!document.querySelector('.wv-refresh').disabled")
 panel=page.get_by_role('region',name='Train + bus filters')
 assert panel.get_by_label('Changes between services').input_value()=='any'
 assert panel.get_by_label('Changes between services').locator('option[value=direct]').count()==0
 # Every mode switch should still carry SL, even after advanced filters reset.
 assert all(r.get('travelClass')=='SL' for r in requests[sleeper_start:]),[(r.get('travelClass'),r.get('transport')) for r in requests]
 group.get_by_role('button',name='All transport',exact=True).click()
 page.wait_for_function("!document.querySelector('.wv-refresh').disabled")
 assert page.get_by_role('region',name='All transport filters').get_by_role('group',name='Train class').is_visible()
 assert requests[-1]['modes']==['train','bus']
 group.get_by_role('button',name='Train + bus',exact=True).click()
 page.wait_for_function("!document.querySelector('.wv-refresh').disabled")
 page.get_by_role('button',name='Journey filters',exact=True).click()
 comparison.scroll_into_view_if_needed();page.screenshot(path='/tmp/wayvaya-filters-desktop.png',full_page=False)
 # Global comparison on a later page returns to the matching page-1 card.
 page.get_by_role('button',name='Next page',exact=True).click()
 page.wait_for_function("!document.querySelector('.wv-refresh').disabled")
 comparison.locator('.wv-comparison-options button').nth(3).click()
 page.wait_for_function("!document.querySelector('.wv-refresh').disabled")
 assert page.locator('#journey-card-4').get_attribute('class').find('is-selected')>=0
 page.set_viewport_size({'width':390,'height':844})
 page.get_by_role('button',name='Journey filters',exact=True).click()
 assert page.get_by_role('region',name='Train + bus filters').is_visible()
 assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
 page.get_by_role('region',name='Train + bus filters').scroll_into_view_if_needed();page.screenshot(path='/tmp/wayvaya-filters-panel-mobile.png',full_page=False)
 page.get_by_role('button',name='Journey filters',exact=True).click()
 page.locator('#journey-card-1').scroll_into_view_if_needed();page.screenshot(path='/tmp/wayvaya-filters-mobile.png',full_page=False)
 page.get_by_role('button',name='View journey 1 timeline',exact=True).click()
 page.get_by_role('dialog',name='Journey itinerary').wait_for()
 page.keyboard.press('Escape')
 assert not errors,errors
 print('PASS: class/quota preserve modes and filters, initial hydration, contextual controls/reset/mixed constraints, detailed overnight legs, global top-five map selection across pages, honest bus maps, mobile layout and dialog. Requests:',len(requests),flush=True)
 browser.close()
