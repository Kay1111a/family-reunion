"""Stage or remove the local-only browser verification route."""
import argparse
from pathlib import Path
import json
import shutil
root=Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--dist', type=Path, default=root/'dist')
parser.add_argument('--clean', action='store_true')
args = parser.parse_args()
dest = args.dist
names=['qa.html','qa-run.js','qa-worker.js','qa-baseline.html','qa-frames.html','qa-frames.js','qa-app.html','qa-app.js','qa-forms.js','qa-api.js','qa-person-crud.html','qa-person-crud.js']
if args.clean:
    for name in names:(dest/name).unlink(missing_ok=True)
else:
    for src,target in [('browser-checks.html','qa.html'),('browser-checks.js','qa-run.js')]:
        shutil.copyfile(root/'tests'/src,dest/target)
    worker=(dest/'worker.js').read_text().replace("'family-reunion-v1'","new URL(location.href).searchParams.get('store')").replace("'family-reunion-db'","'kinfolk-qa:'+new URL(location.href).searchParams.get('store')")
    fixture = (root / 'core/tests/support/legacy-sample.sql').read_text(encoding='utf-8')
    worker = worker.replace(
        '      const result = run(cmd, payload);',
        '      const result = run(cmd, payload);\n'
        "      if (cmd === 'initialize' && revision === 0) {\n"
        f'        db.exec({json.dumps(fixture)});\n'
        "        run('add_relationship', { kind: 'spouse', a: 'p01', b: 'p02' });\n"
        "        db.exec(\"INSERT INTO reunion_roster VALUES('original','p05'),('original','p08');"
        " INSERT INTO reunion_groups SELECT 'original', id FROM family_groups;\");\n"
        "      }",
    )
    (dest/'qa-worker.js').write_text(worker)
    # Isolate the application exercised in the iframe from the user's real tree.
    api=(dest/'api.js').read_text().replace("new Worker('worker.js')", "new Worker('qa-worker.js?store='+encodeURIComponent(new URL(location.href).searchParams.get('store')))")
    (dest/'qa-api.js').write_text(api)
    for module in ['app','forms']:
        source=(dest/(module+'.js')).read_text().replace("'./api.js'", "'./qa-api.js'").replace("'./forms.js'", "'./qa-forms.js'").replace("'family-reunion-preferences'", "'reunion-qa-prefs:'+new URL(location.href).searchParams.get('store')").replace("'family-reunion-updates'", "'reunion-qa-updates:'+new URL(location.href).searchParams.get('store')")
        (dest/('qa-'+module+'.js')).write_text(source)
    (dest/'qa-app.html').write_text((dest/'index.html').read_text().replace('src="app.js"', 'src="qa-app.js"'))

    (dest/'qa-frames.html').write_text((root/'tests/browser-checks.html').read_text().replace('qa-run.js','qa-frames.js').replace('Family Reunion verification','Foreground frame benchmark'))
    shutil.copyfile(root/'tests/frame-benchmark.js',dest/'qa-frames.js')

    (dest/'qa-person-crud.html').write_text('<!doctype html><meta charset="utf-8"><title>Person records verification</title><h1>Person records verification</h1><pre id="results" role="status"></pre><script type="module" src="qa-person-crud.js"></script>')
    shutil.copyfile(root/'tests/person-crud.js',dest/'qa-person-crud.js')
