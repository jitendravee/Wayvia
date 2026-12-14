import unittest,io,csv,zipfile
from pipeline import compile_feed

SOURCE={"id":"test","region":"Fixture","url":"https://example.com/feed.zip","publisher":"Fixture","license":"fixture","licenseUrl":"https://example.com/license","accuracy":"published-schedule"}
def archive(overrides=None):
    files={"agency.txt":"agency_name,agency_url,agency_timezone\nFixture,https://example.com,Asia/Kolkata\n","stops.txt":"stop_id,stop_name,stop_lat,stop_lon\na,A,28.6,77.2\nb,B,28.7,77.2\n","routes.txt":"route_id,route_short_name,route_type\nr,42,3\n","trips.txt":"route_id,service_id,trip_id\nr,S,t\n","calendar.txt":"service_id,monday,start_date,end_date\nS,1,20260101,20261231\n","stop_times.txt":"trip_id,arrival_time,departure_time,stop_id,stop_sequence\nt,25:00:00,25:00:00,a,1\nt,25:10:00,25:10:00,b,2\n"}
    files.update(overrides or {});out=io.BytesIO()
    with zipfile.ZipFile(out,"w") as z:
        for name,text in files.items():z.writestr(name,text)
    return out.getvalue()
class PipelineTests(unittest.TestCase):
    def test_real_service_days_and_provenance_survive_compilation(self):
        feed=compile_feed(archive(),SOURCE,"20261214")
        self.assertEqual(feed["patterns"][0]["departures"][0],[90000,"S","t"])
        self.assertEqual(feed["patterns"][0]["mode"],"BUS")
        self.assertEqual(feed["license"],"fixture")
        self.assertEqual(len(feed["sha256"]),64)
    def test_expired_calendars_and_broken_references_are_rejected(self):
        with self.assertRaisesRegex(ValueError,"Expired"):compile_feed(archive(),SOURCE,"20270101")
        with self.assertRaisesRegex(ValueError,"reference"):compile_feed(archive({"trips.txt":"route_id,service_id,trip_id\nr,MISSING,t\n"}),SOURCE,"20261214")
    def test_malformed_time_direction_is_rejected(self):
        bad="trip_id,arrival_time,departure_time,stop_id,stop_sequence\nt,08:00:00,08:00:00,a,1\nt,07:30:00,07:30:00,b,2\n"
        with self.assertRaisesRegex(ValueError,"monotonic"):compile_feed(archive({"stop_times.txt":bad}),SOURCE,"20261214")
if __name__=="__main__":unittest.main()
