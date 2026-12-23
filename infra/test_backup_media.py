import io,json,pathlib,tempfile,unittest
from backup_media import snapshot,verify,restore,keyfile
from audit_cleanup import candidates

class Fake:
    def __init__(self,data):self.data=data
    def get_paginator(self,name):
        class Pages:
            def __init__(self,data):self.data=data
            def paginate(self,Bucket):yield {"Contents":[{"Key":k,"Size":len(v)} for k,v in self.data[Bucket].items()]}
        return Pages(self.data)
    def get_object(self,Bucket,Key):return {"Body":io.BytesIO(self.data[Bucket][Key]),"ContentType":"audio/mpeg"}
    def put_object(self,Bucket,Key,Body,**kw):
        if Key in self.data[Bucket]:raise ValueError("collision")
        assert kw["IfNoneMatch"]=="*"
        self.data[Bucket][Key]=Body.read()

class TestBackup(unittest.TestCase):
    def test_snapshot_restore_and_corruption(self):
        original={"audio/u/a.mp3":b"song","covers/u/a.jpg":b"cover","audio/u/orphan.mp3":b"orphan","audio-files/legacy":b"legacy"}
        fake=Fake({"source":original.copy(),"recovery":{}})
        with tempfile.TemporaryDirectory() as d:
            p=pathlib.Path(d);meta=p/"meta.json";out=p/"backup"
            info={"version":1,"tracks":[{"audio_path":"u/a.mp3"}],"transmissions":[{"cover_path":"u/a.jpg"}],"songs":[],"profiles":[]}
            meta.write_text(json.dumps(info))
            self.assertEqual(snapshot(fake,"source",meta,out),(4,sum(map(len,original.values()))))
            m=verify(out);self.assertEqual(candidates(m,info),["audio/u/orphan.mp3"])
            self.assertEqual(restore(fake,"recovery",out),4);self.assertFalse(fake.data["recovery"])
            restore(fake,"recovery",out,True);self.assertEqual(fake.data["recovery"],original)
            restore(fake,"recovery",out,True)
            with self.assertRaises(ValueError):restore(fake,"source",out,True)
            (out/"media"/keyfile("audio/u/a.mp3")).write_bytes(b"bad!")
            with self.assertRaises(ValueError):verify(out)
            self.assertEqual(fake.data["source"],original)
if __name__=="__main__":unittest.main()
