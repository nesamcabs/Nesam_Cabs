const edit = require('./edit.cjs');
edit('src/domain/noticeDesigns.ts', [
['poly(g, [[-200, -40], [-110, -105], [-36, -40]], p.a);\n    poly(g, [[200, -40], [100, -120], [36, -40]], p.b);', 'poly(g, [[-200, -40], [-110, -105], [-36, -40]], "#3aa675");\n    poly(g, [[200, -40], [100, -120], [36, -40]], "#1f7a4d");'],
['box(g, -32, 118, 64, 62, 30, WHITE);', 'g.beginPath(); g.roundRect(-26, 114, 52, 66, [26, 26, 0, 0]); g.fillStyle = "#5c1a22"; g.fill();'],
['d("ramzan", "Ramzan moon", "Festival", "side", "crescent", FOREST),', 'd("ramzan", "Ramzan moon", "Festival", "side", "crescent", { ...FOREST, a: "#ffd666", b: "#ffffff" }),'],
]);
