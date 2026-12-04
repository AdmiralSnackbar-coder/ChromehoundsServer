s = open('src/infrastructure/presentation/controllers/xstorage.controller.ts').read()
old = "    const result: UploadState = await this.commandBus.execute("
new = "    this.logger.log('DEBUG rawBody: ' + (req.rawBody ? req.rawBody.length : 'UNDEFINED'));\n    const result: UploadState = await this.commandBus.execute("
count = s.count(old)
s = s.replace(old, new, 1)
open('src/infrastructure/presentation/controllers/xstorage.controller.ts', 'w').write(s)
print('replaced', count, 'occurrences')
"