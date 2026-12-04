s = open("xws/src/infrastructure/presentation/controllers/xstorage.controller.ts").read()
s = s.replace("${(req.rawBody ? req.rawBody.byteLength : 0):}b", "0b")
open("xws/src/infrastructure/presentation/controllers/xstorage.controller.ts", "w").write(s)
remaining = [l for l in s.split("\n") if "req.rawBody ? req.rawBody.byteLength" in l]
print("remaining problematic lines:", len(remaining))