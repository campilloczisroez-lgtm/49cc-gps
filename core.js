var GPS49 = (function(exports) {
	Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
	// packages/core/src/types.ts
	const LEGAL_MAX_KMH = 45;
	const DEFAULT_PROFILE = {
		maxSpeedKmh: 45,
		avgSpeedKmh: 35,
		avoidUnpaved: true,
		avoidMainRoads: true
	};
	// packages/core/src/geo.ts
	const R = 6371008.8;
	const rad = Math.PI / 180;
	function distance(a, b) {
		const dLat = (b[1] - a[1]) * rad, dLon = (b[0] - a[0]) * rad;
		const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
		return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
	}
	function bearing(a, b) {
		const y = Math.sin((b[0] - a[0]) * rad) * Math.cos(b[1] * rad);
		const x = Math.cos(a[1] * rad) * Math.sin(b[1] * rad) - Math.sin(a[1] * rad) * Math.cos(b[1] * rad) * Math.cos((b[0] - a[0]) * rad);
		return (Math.atan2(y, x) / rad + 360) % 360;
	}
	/** Diferencia con signo b-a en (-180, 180]. */
	const angleDiff = (a, b) => {
		const d = ((b - a) % 360 + 540) % 360 - 180;
		return d === -180 ? 180 : d;
	};
	function destination(p, brg, m) {
		const d = m / R, b = brg * rad, la = p[1] * rad, lo = p[0] * rad;
		const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
		return [(lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2))) / rad, la2 / rad];
	}
	/** Proyección de p sobre el tramo a-b (plano local). */
	function project(p, a, b) {
		const k = Math.cos(p[1] * rad), bx = (b[0] - a[0]) * k, by = b[1] - a[1], px = (p[0] - a[0]) * k, py = p[1] - a[1];
		const l = bx * bx + by * by, t = l ? Math.max(0, Math.min(1, (px * bx + py * by) / l)) : 0;
		const point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
		return {
			point,
			t,
			dist: distance(p, point)
		};
	}
	const lineLength = (l) => {
		let s = 0;
		for (let i = 1; i < l.length; i++) s += distance(l[i - 1], l[i]);
		return s;
	};
	function cumulative(l) {
		const c = [0];
		for (let i = 1; i < l.length; i++) c.push(c[i - 1] + distance(l[i - 1], l[i]));
		return c;
	}
	/** Polilínea codificada (Valhalla usa precisión 6). */
	function encodePolyline(l, precision = 6) {
		let s = "", a = 0, b = 0;
		const f = 10 ** precision, e = (v) => {
			v = v < 0 ? ~(v << 1) : v << 1;
			while (v >= 32) {
				s += String.fromCharCode((32 | v & 31) + 63);
				v >>>= 5;
			}
			s += String.fromCharCode(v + 63);
		};
		for (const [x, y] of l) {
			const la = Math.round(y * f), lo = Math.round(x * f);
			e(la - a);
			e(lo - b);
			a = la;
			b = lo;
		}
		return s;
	}
	function decodePolyline(s, precision = 6) {
		const f = 10 ** precision, out = [];
		let i = 0, lat = 0, lon = 0;
		const next = () => {
			let r = 0, sh = 0, b;
			do {
				b = s.charCodeAt(i++) - 63;
				r |= (b & 31) << sh;
				sh += 5;
			} while (b >= 32);
			return r & 1 ? ~(r >> 1) : r >> 1;
		};
		while (i < s.length) {
			lat += next();
			lon += next();
			out.push([lon / f, lat / f]);
		}
		return out;
	}
	// packages/core/src/legal.ts
	const d = (verdict, code, reason) => ({
		verdict,
		code,
		reason
	});
	const NO = /* @__PURE__ */ new Set([
		"no",
		"private",
		"agricultural",
		"forestry",
		"agricultural;forestry",
		"emergency",
		"military",
		"permit",
		"psv",
		"bus",
		"delivery",
		"residents",
		"use_sidepath",
		"official",
		"employees"
	]);
	const YES = /* @__PURE__ */ new Set([
		"yes",
		"permissive",
		"designated",
		"public"
	]);
	const DEST = /* @__PURE__ */ new Set(["destination", "customers"]);
	const ROADS = /* @__PURE__ */ new Set([
		"trunk",
		"trunk_link",
		"primary",
		"primary_link",
		"secondary",
		"secondary_link",
		"tertiary",
		"tertiary_link",
		"unclassified",
		"residential",
		"living_street",
		"service",
		"road"
	]);
	const NOT_ROADS = /* @__PURE__ */ new Set([
		"footway",
		"path",
		"steps",
		"pedestrian",
		"cycleway",
		"bridleway",
		"corridor",
		"busway",
		"bus_guideway",
		"raceway",
		"platform",
		"escape",
		"proposed",
		"construction",
		"abandoned",
		"elevator",
		"via_ferrata"
	]);
	const BAD = /* @__PURE__ */ new Set([
		"impassable",
		"very_horrible",
		"horrible",
		"very_bad"
	]);
	const kmh = (v) => {
		const m = v?.match(/^(\d+)\s*(mph)?$/);
		return m ? +m[1] * (m[2] ? 1.609 : 1) : null;
	};
	/** Acceso más específico primero: moped > motor_vehicle > vehicle > access. Con variante por sentido. */
	function accessTag(t, forward = true) {
		for (const k of [
			"moped",
			"motor_vehicle",
			"vehicle",
			"access"
		]) for (const key of [`${k}:${forward ? "forward" : "backward"}`, k]) if (t[key]) return {
			key,
			value: t[key]
		};
		return null;
	}
	function onewayState(t) {
		const v = t["oneway:moped"] ?? t["oneway:motor_vehicle"] ?? t.oneway;
		if (v === "yes" || v === "1" || v === "true") return "forward";
		if (v === "-1" || v === "reverse") return "backward";
		if (v === "reversible" || v === "alternating") return "unknown";
		if (v === "no") return "both";
		return t.junction === "roundabout" || t.junction === "circular" ? "forward" : "both";
	}
	function evaluateWay(t, forward = true) {
		const h = t.highway;
		if (!h) return t.route === "ferry" ? d("unverified", "FERRY", "Tramo en ferri: confirma horarios y admisión") : d("forbidden", "NOT_A_ROAD", "No es una carretera");
		if (h === "motorway" || h === "motorway_link") return d("forbidden", "MOTORWAY", "Autopista o autovía");
		if (t.motorroad === "yes") return d("forbidden", "MOTORROAD", "Vía reservada a automóviles");
		const trunk = h === "trunk" || h === "trunk_link", max = kmh(t.maxspeed), min = kmh(t.minspeed);
		if (/autov[ií]a|autopista/i.test(`${t.name ?? ""} ${t.official_name ?? ""}`) && (trunk || h.startsWith("primary"))) return d("forbidden", "AUTOVIA_NAME", "Autovía o autopista según su nombre");
		if (max != null && max > 100) return d("forbidden", "FAST_ROAD", `Límite de ${Math.round(max)} km/h, propio de autovía`);
		if (min != null && min > 45) return d("forbidden", "MIN_SPEED", "Velocidad mínima superior a la de un ciclomotor");
		const a = accessTag(t, forward);
		if (a && NO.has(a.value)) return d("forbidden", "ACCESS", `Acceso prohibido o reservado (${a.key}=${a.value})`);
		if (NOT_ROADS.has(h) && !(a && a.key !== "access" && YES.has(a.value) && ![
			"proposed",
			"construction",
			"abandoned"
		].includes(h))) return d("forbidden", "NOT_FOR_MOTOR", "Vía no destinada a vehículos de motor");
		if (!ROADS.has(h) && h !== "track" && !NOT_ROADS.has(h)) return d("unverified", "UNKNOWN_CLASS", `Tipo de vía no reconocido (${h})`);
		if (BAD.has(t.smoothness) || t["4wd_only"] === "yes") return d("forbidden", "UNSUITABLE", "Firme no apto para el vehículo");
		const cond = [
			"moped",
			"motor_vehicle",
			"vehicle",
			"access"
		].map((k) => t[`${k}:conditional`]).find(Boolean);
		if (cond) return d("unverified", "CONDITIONAL", `Acceso con condiciones: ${cond}`);
		if (onewayState(t) === "unknown") return d("unverified", "REVERSIBLE", "Sentido variable según horario");
		if (a && DEST.has(a.value)) return d("destination", "DESTINATION", "Solo para acceder a destino");
		if (a && !YES.has(a.value)) return d("unverified", "ACCESS_UNKNOWN", `Acceso sin interpretar (${a.key}=${a.value})`);
		if (h === "track" && !(a && YES.has(a.value))) return d("unverified", "TRACK", "Pista o camino sin permiso de paso confirmado");
		if (h === "service" && t.service === "driveway" && !a) return d("unverified", "DRIVEWAY", "Acceso particular sin permiso confirmado");
		if (trunk && !(a?.key.startsWith("moped") && YES.has(a.value)) && (max != null && max >= 100 || t.expressway === "yes" || t.oneway === "yes" && h === "trunk" && +(t.lanes ?? 0) >= 2 && !(max != null && max <= 80))) return d("unverified", "DUAL_TRUNK", "Carretera principal desdoblada: confirma la señalización de acceso");
		return d("allowed", "OK", "Apta según la cartografía");
	}
	const isOpenFor = (t, forward) => {
		const o = onewayState(t);
		return o === "both" || o === "unknown" || o === "forward" === forward;
	};
	/** ¿Es una salida visible de la rotonda en ese nodo? Cuenta también las vedadas a ciclomotores: el conductor las ve. */
	function isRoundaboutExit(w, node) {
		const t = w.tags, i = w.nodes.indexOf(node), last = w.nodes.length - 1;
		if (i < 0 || t.junction === "roundabout" || t.junction === "circular") return false;
		if (!ROADS.has(t.highway) && !/^motorway/.test(t.highway ?? "") || t.highway === "service" && (t.service === "driveway" || t.access === "private")) return false;
		const o = onewayState({
			...t,
			"oneway:moped": t.oneway ?? "no"
		});
		return o === "forward" ? i < last : o === "backward" ? i > 0 : true;
	}
	function evaluateBarrier(t) {
		const a = accessTag(t);
		if (a && NO.has(a.value)) return d("forbidden", "BARRIER", "Barrera cerrada a ciclomotores");
		if (a && YES.has(a.value)) return d("allowed", "OK", "");
		if ([
			"bollard",
			"block",
			"jersey_barrier",
			"debris",
			"cycle_barrier",
			"stile",
			"turnstile",
			"kissing_gate",
			"log",
			"chain"
		].includes(t.barrier)) return d("forbidden", "BARRIER", `Paso cortado (${t.barrier})`);
		if ([
			"gate",
			"lift_gate",
			"swing_gate",
			"sliding_gate"
		].includes(t.barrier)) return d("unverified", "GATE", "Hay una puerta o barrera: puede estar cerrada");
		return d("allowed", "OK", "");
	}
	/** ¿La restricción de giro afecta a ciclomotores? */
	function restrictionValue(t) {
		if (/\b(moped|motor_vehicle)\b/.test(t.except ?? "")) return null;
		return t["restriction:moped"] ?? t["restriction:motor_vehicle"] ?? t.restriction ?? null;
	}
	// packages/core/src/validator.ts
	const TOL = 12;
	function locate(way, p) {
		let best = {
			pos: 0,
			dist: 1e400,
			brg: 0
		};
		for (let i = 1; i < way.coords.length; i++) {
			const q = project(p, way.coords[i - 1], way.coords[i]);
			if (q.dist < best.dist) best = {
				pos: i - 1 + q.t,
				dist: q.dist,
				brg: bearing(way.coords[i - 1], way.coords[i])
			};
		}
		return best;
	}
	function validateRoute(segments, m) {
		const issues = [], rejected = [], placed = [], dest = [];
		const add = (s, code, message, severity) => {
			if (!issues.some((i) => i.code === code && i.wayId === s.wayId)) issues.push({
				code,
				message,
				wayId: s.wayId || null,
				at: s.shape[0] ?? null,
				severity
			});
			if (severity === "forbidden" && !rejected.includes(s)) rejected.push(s);
		};
		if (!segments.length) return {
			issues: [{
				code: "EMPTY",
				message: "Ruta sin tramos",
				wayId: null,
				at: null,
				severity: "forbidden"
			}],
			rejected,
			ok: false
		};
		segments.forEach((s, i) => {
			dest[i] = false;
			placed[i] = null;
			const way = m.ways.get(s.wayId);
			if (!way) return add(s, "NOT_IN_MAP", "Tramo que no existe en la cartografía", "forbidden");
			if (s.shape.some((p) => locate(way, p).dist > TOL)) return add(s, "OFF_GEOMETRY", "El trazado no coincide con la carretera", "forbidden");
			let k = 1, long = 0;
			for (let j = 1; j < s.shape.length; j++) {
				const l = distance(s.shape[j - 1], s.shape[j]);
				if (l > long) {
					long = l;
					k = j;
				}
			}
			const A = s.shape[k - 1] ?? s.shape[0], B = s.shape[k] ?? A, at = locate(way, [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2]);
			const forward = long < .5 || Math.abs(angleDiff(at.brg, bearing(A, B))) <= 90;
			placed[i] = {
				way,
				forward,
				a: locate(way, s.shape[0]).pos,
				b: locate(way, s.shape[s.shape.length - 1]).pos
			};
			const v = evaluateWay(way.tags, forward);
			if (v.verdict === "forbidden" || v.verdict === "unverified") add(s, v.code, v.reason, v.verdict);
			if (v.verdict === "destination") dest[i] = true;
			if (long >= .5 && !isOpenFor(way.tags, forward)) add(s, "WRONG_WAY", "Circularía en sentido contrario", "forbidden");
			const { a, b } = placed[i];
			const [lo, hi] = a <= b ? [a, b] : [b, a];
			if (way.nodes[0] !== way.nodes[way.nodes.length - 1]) for (let n = Math.ceil(lo - .001); n <= Math.floor(hi + .001); n++) {
				const t = m.barriers.get(way.nodes[n]);
				if (!t) continue;
				const q = evaluateBarrier(t);
				if (q.verdict === "forbidden" || q.verdict === "unverified") add(s, q.code, q.reason, q.verdict);
			}
		});
		const first = dest.indexOf(false), last = dest.lastIndexOf(false);
		if (first >= 0) segments.forEach((s, i) => {
			if (dest[i] && i > first && i < last) add(s, "THROUGH_DESTINATION", "Atraviesa una vía reservada a acceso a destino", "forbidden");
		});
		for (let i = 1; i < segments.length; i++) {
			const p = segments[i - 1], s = segments[i], A = placed[i - 1], B = placed[i];
			if (!A || !B) continue;
			const end = p.shape[p.shape.length - 1];
			if (distance(end, s.shape[0]) > 3) {
				add(s, "GAP", "Los tramos no conectan entre sí", "forbidden");
				continue;
			}
			if (A.way.id === B.way.id) continue;
			const shared = A.way.nodes.filter((n) => B.way.nodes.includes(n)).find((n) => distance(A.way.coords[A.way.nodes.indexOf(n)], end) < 5);
			if (shared == null) {
				add(s, "NO_JUNCTION", "Las carreteras no se cruzan al mismo nivel en ese punto", "forbidden");
				continue;
			}
			for (const r of m.restrictions) {
				if (r.via !== shared || r.from !== A.way.id) continue;
				const v = restrictionValue(r.tags);
				if (!v) continue;
				if (v.startsWith("no_") && r.to === B.way.id) add(s, "TURN", "Giro prohibido", "forbidden");
				if (v.startsWith("only_") && r.to !== B.way.id) add(s, "TURN", "Giro no permitido: dirección obligatoria", "forbidden");
			}
		}
		return {
			issues,
			rejected,
			ok: !issues.some((i) => i.severity === "forbidden")
		};
	}
	// packages/core/src/gps.ts
	/** Descarta saltos imposibles y suaviza posición y rumbo. Velocidades en m/s. */
	var GpsFilter = class GpsFilter {
		last = null;
		variance = 0;
		rejected = 0;
		static MAX_ACCURACY = 60;
		static MAX_SPEED = 40;
		static MOVING = 1.4;
		push(f) {
			if (!Number.isFinite(f.lon) || !Number.isFinite(f.lat) || !(f.accuracy >= 0) || f.accuracy > GpsFilter.MAX_ACCURACY) return null;
			const p = [f.lon, f.lat], L = this.last;
			if (!L || f.time - L.time > 15e3) return this.accept({
				point: p,
				speed: Math.max(0, f.speed ?? 0),
				heading: f.speed && f.speed > GpsFilter.MOVING && f.heading != null && f.heading >= 0 ? f.heading : null,
				accuracy: f.accuracy,
				time: f.time
			}, f.accuracy ** 2);
			const dt = (f.time - L.time) / 1e3;
			if (dt <= 0) return null;
			const jump = distance(L.point, p);
			if (jump > GpsFilter.MAX_SPEED * dt + L.accuracy + f.accuracy) {
				if (++this.rejected < 4) return null;
				this.last = null;
				return this.push(f);
			}
			const est = jump / dt, speed = f.speed != null && f.speed >= 0 ? f.speed : est, moving = speed > GpsFilter.MOVING;
			const q = this.variance + dt * Math.max(1, speed * speed), k = q / (q + Math.max(9, f.accuracy ** 2)), g = moving ? Math.max(k, .35) : Math.min(k, .25);
			const point = [L.point[0] + (p[0] - L.point[0]) * g, L.point[1] + (p[1] - L.point[1]) * g];
			let heading = L.heading;
			if (moving && f.heading != null && f.heading >= 0) heading = heading == null ? f.heading : (heading + angleDiff(heading, f.heading) * Math.min(1, .25 + speed / 20) + 360) % 360;
			return this.accept({
				point,
				speed: moving ? speed : 0,
				heading,
				accuracy: f.accuracy,
				time: f.time
			}, (1 - k) * q);
		}
		accept(p, v) {
			this.last = p;
			this.variance = v;
			this.rejected = 0;
			return p;
		}
		status(now) {
			if (!this.last) return "searching";
			const age = now - this.last.time;
			return age > 8e3 ? "lost" : this.last.accuracy > 25 || age > 4e3 ? "weak" : "good";
		}
	};
	// packages/core/src/navigation.ts
	/** Ajuste de la posición a la ruta activa y detección de desvío. */
	var RouteTracker = class {
		route;
		cum;
		total;
		along = 0;
		offSince = null;
		offCount = 0;
		seen = false;
		constructor(route) {
			this.route = route;
			this.cum = cumulative(route.geometry);
			this.total = this.cum[this.cum.length - 1];
		}
		/** Busca cerca del avance previo para no saltar de rama donde la ruta se cruza consigo misma. */
		update(p) {
			const g = this.route.geometry, near = this.scan(p, this.seen ? this.along - 60 : 0, this.along + (this.seen ? 400 : 300));
			let b = near;
			if (near.off > 60) {
				const all = this.scan(p, 0, 1e400);
				if (all.off < 20 && all.score < near.score) b = all;
			}
			if (b.off < 60) {
				this.along = b.along;
				this.seen = true;
			}
			const ms = this.route.maneuvers, i = ms.findIndex((m) => this.cum[m.index] > b.along + 3), next = i >= 0 ? ms[i] : null, remainingM = Math.max(0, this.total - b.along);
			return {
				snapped: b.point,
				index: b.i,
				alongM: b.along,
				offsetM: b.off,
				bearing: bearing(g[b.i], g[b.i + 1] ?? g[b.i]),
				remainingM,
				remainingS: this.total ? this.route.durationS * remainingM / this.total : 0,
				next,
				distanceToNextM: next ? this.cum[next.index] - b.along : remainingM,
				after: i >= 0 ? ms[i + 1] ?? null : null,
				arrived: remainingM < 25 && b.off < 40
			};
		}
		scan(p, from, to) {
			const g = this.route.geometry;
			let r = {
				off: 1e400,
				along: 0,
				i: 0,
				point: g[0],
				score: 1e400
			};
			for (let i = 0; i < g.length - 1; i++) {
				if (this.cum[i + 1] < from || this.cum[i] > to) continue;
				const q = project(p.point, g[i], g[i + 1]), turn = p.heading != null && p.speed > 2 ? Math.abs(angleDiff(p.heading, bearing(g[i], g[i + 1]))) : 0;
				const score = q.dist + (turn > 100 ? 25 : 0);
				if (score < r.score) r = {
					off: q.dist,
					along: this.cum[i] + q.t * (this.cum[i + 1] - this.cum[i]),
					i,
					point: q.point,
					score
				};
			}
			return r;
		}
		/** Verdadero solo tras varias lecturas fiables fuera de la ruta: un punto suelto no recalcula. */
		isOffRoute(p, pr) {
			const limit = Math.max(30, p.accuracy * 1.5);
			if (pr.offsetM <= limit) {
				this.offSince = null;
				this.offCount = 0;
				return false;
			}
			if (p.accuracy > 40) return false;
			this.offSince ??= p.time;
			this.offCount++;
			return this.offCount >= 3 && p.time - this.offSince >= 3e3;
		}
	};
	/** Evita recálculos en cadena: espera creciente y un solo cálculo a la vez. */
	var RerouteGate = class {
		busy = false;
		nextAt = 0;
		fails = 0;
		tryStart(now) {
			if (this.busy || now < this.nextAt) return false;
			this.busy = true;
			return true;
		}
		finish(now, ok) {
			this.busy = false;
			this.fails = ok ? 0 : this.fails + 1;
			this.nextAt = now + (ok ? 8e3 : Math.min(6e4, 5e3 * 2 ** this.fails));
		}
	};
	// packages/core/src/camera.ts
	/** Cámara de conducción: rumbo arriba, giro progresivo y zoom según velocidad y próxima maniobra. */
	var FollowCamera = class FollowCamera {
		bearing = null;
		zoom = 16.5;
		time = 0;
		static MAX_TURN = 90;
		static ZOOM_RATE = .5;
		update(p, pr) {
			const dt = this.time ? Math.min(2, Math.max(0, (p.time - this.time) / 1e3)) : 0;
			this.time = p.time;
			const onRoute = pr != null && pr.offsetM < 25, want = p.speed > 1.4 ? onRoute ? pr.bearing : p.heading : null;
			if (want != null) {
				if (this.bearing == null) this.bearing = want;
				else {
					const d = angleDiff(this.bearing, want), lim = FollowCamera.MAX_TURN * dt;
					if (Math.abs(d) > 2) this.bearing = (this.bearing + Math.max(-lim, Math.min(lim, d * .7)) + 360) % 360;
				}
			}
			let z = 17 - Math.min(1.6, p.speed / 12.5 * 1.3);
			if (pr && pr.distanceToNextM < 180) z = Math.max(z, 17.2);
			this.zoom += Math.max(-FollowCamera.ZOOM_RATE * dt, Math.min(FollowCamera.ZOOM_RATE * dt, z - this.zoom));
			return {
				center: onRoute ? pr.snapped : p.point,
				bearing: this.bearing ?? 0,
				zoom: this.zoom,
				pitch: 50
			};
		}
	};
	// packages/core/src/voice.ts
	const ord = {
		es: [
			"",
			"primera",
			"segunda",
			"tercera",
			"cuarta",
			"quinta",
			"sexta",
			"séptima",
			"octava"
		],
		ca: [
			"",
			"primera",
			"segona",
			"tercera",
			"quarta",
			"cinquena",
			"sisena",
			"setena",
			"vuitena"
		],
		en: [
			"",
			"first",
			"second",
			"third",
			"fourth",
			"fifth",
			"sixth",
			"seventh",
			"eighth"
		]
	};
	const round = (m) => m >= 1e3 ? Math.round(m / 100) / 10 : m >= 100 ? Math.round(m / 50) * 50 : Math.max(10, Math.round(m / 10) * 10);
	const P = {
		es: {
			dist: (m) => {
				const r = round(m);
				return m >= 950 ? `En ${String(m >= 1e3 ? r : 1).replace(".", ",")} kilómetro${r === 1 || m < 1e3 ? "" : "s"}` : `En ${r} metros`;
			},
			onto: (s) => ` por ${s}`,
			off: "Has salido de la ruta.",
			recalc: "Recalculando.",
			arrived: "Has llegado a tu destino.",
			noRoute: "No encuentro una ruta permitida para ciclomotor. Detente en un lugar seguro.",
			gpsLost: "Señal GPS perdida.",
			then: "y después",
			act: (m) => ({
				depart: "inicia la marcha",
				arrive: "llegarás a tu destino",
				stopover: "llegarás a la parada",
				continue: "continúa recto",
				left: "gira a la izquierda",
				right: "gira a la derecha",
				slight_left: "gira ligeramente a la izquierda",
				slight_right: "gira ligeramente a la derecha",
				sharp_left: "gira cerrado a la izquierda",
				sharp_right: "gira cerrado a la derecha",
				uturn: "cambia de sentido",
				merge: "incorpórate",
				roundabout: `en la rotonda toma la ${ord.es[m.exit ?? 0] || "salida indicada"}${ord.es[m.exit ?? 0] ? " salida" : ""}`
			})[m.kind]
		},
		ca: {
			dist: (m) => {
				const r = round(m);
				return m >= 950 ? `D'aquí a ${String(m >= 1e3 ? r : 1).replace(".", ",")} quilòmetre${r === 1 || m < 1e3 ? "" : "s"}` : `D'aquí a ${r} metres`;
			},
			onto: (s) => ` per ${s}`,
			off: "Has sortit de la ruta.",
			recalc: "Recalculant.",
			arrived: "Has arribat a la teva destinació.",
			noRoute: "No trobo cap ruta permesa per a ciclomotor. Atura't en un lloc segur.",
			gpsLost: "Senyal GPS perdut.",
			then: "i després",
			act: (m) => ({
				depart: "inicia la marxa",
				arrive: "arribaràs a la destinació",
				stopover: "arribaràs a la parada",
				continue: "continua recte",
				left: "gira a l'esquerra",
				right: "gira a la dreta",
				slight_left: "gira lleugerament a l'esquerra",
				slight_right: "gira lleugerament a la dreta",
				sharp_left: "gira tancat a l'esquerra",
				sharp_right: "gira tancat a la dreta",
				uturn: "canvia de sentit",
				merge: "incorpora't",
				roundabout: `a la rotonda pren la ${ord.ca[m.exit ?? 0] || "sortida indicada"}${ord.ca[m.exit ?? 0] ? " sortida" : ""}`
			})[m.kind]
		},
		en: {
			dist: (m) => {
				const r = round(m);
				return m >= 950 ? `In ${m >= 1e3 ? r : 1} kilometre${r === 1 || m < 1e3 ? "" : "s"}` : `In ${r} metres`;
			},
			onto: (s) => ` onto ${s}`,
			off: "You are off route.",
			recalc: "Recalculating.",
			arrived: "You have arrived.",
			noRoute: "No permitted moped route found. Stop somewhere safe.",
			gpsLost: "GPS signal lost.",
			then: "then",
			act: (m) => ({
				depart: "set off",
				arrive: "you will arrive",
				stopover: "you will reach your stop",
				continue: "continue straight",
				left: "turn left",
				right: "turn right",
				slight_left: "bear left",
				slight_right: "bear right",
				sharp_left: "turn sharp left",
				sharp_right: "turn sharp right",
				uturn: "make a U-turn",
				merge: "merge",
				roundabout: `at the roundabout take the ${ord.en[m.exit ?? 0] || "signed"} exit`
			})[m.kind]
		}
	};
	const phrases = (l) => P[l];
	const cap = (s) => s[0].toUpperCase() + s.slice(1);
	const instruction = (m, l) => cap(P[l].act(m)) + (m.street && !["arrive", "stopover"].includes(m.kind) ? P[l].onto(m.street) : "");
	/** Decide qué decir y cuándo. Cada aviso suena una vez por maniobra. */
	var VoiceGuide = class {
		said = /* @__PURE__ */ new Set();
		lastText = "";
		lang;
		constructor(lang = "es") {
			this.lang = lang;
		}
		reset() {
			this.said.clear();
		}
		repeat() {
			return this.lastText;
		}
		update(pr, speed) {
			const L = P[this.lang];
			if (pr.arrived) return this.once("arrived", L.arrived);
			const m = pr.next;
			if (!m) return null;
			const d = pr.distanceToNextM, now = Math.max(25, speed * 4), key = `${m.index}:${m.kind}`;
			if (d <= now) {
				if (m.kind === "arrive") return null;
				this.said.add(key + ":300");
				this.said.add(key + ":1000");
				const a = pr.after, chain = a && m.distanceM < 90 && a.kind !== "arrive" && a.kind !== "continue" ? `, ${L.then} ${L.act(a)}` : "";
				return this.once(key + ":now", instruction(m, this.lang) + chain + ".");
			}
			if (d <= 330 && d > now + 40) {
				this.said.add(key + ":1000");
				return this.once(key + ":300", `${L.dist(d)}, ${L.act(m)}${m.street && !["arrive", "stopover"].includes(m.kind) ? L.onto(m.street) : ""}.`);
			}
			if (d <= 1050 && d > 700) return this.once(key + ":1000", `${L.dist(d)}, ${L.act(m)}.`);
			return null;
		}
		once(k, t) {
			if (this.said.has(k)) return null;
			this.said.add(k);
			this.lastText = t;
			return t;
		}
	};
	// packages/core/src/offline.ts
	var Heap = class {
		h = [];
		get size() {
			return this.h.length;
		}
		push(k, v) {
			const h = this.h;
			let i = h.push([k, v]) - 1;
			while (i) {
				const p = i - 1 >> 1;
				if (h[p][0] <= h[i][0]) break;
				[h[p], h[i]] = [h[i], h[p]];
				i = p;
			}
		}
		pop() {
			const h = this.h, t = h[0][1], l = h.pop();
			if (h.length) {
				h[0] = l;
				let i = 0;
				for (;;) {
					let c = 2 * i + 1;
					if (c >= h.length) break;
					if (c + 1 < h.length && h[c + 1][0] < h[c][0]) c++;
					if (h[i][0] <= h[c][0]) break;
					[h[c], h[i]] = [h[i], h[c]];
					i = c;
				}
			}
			return t;
		}
	};
	const len = (g) => {
		let s = 0;
		for (let i = 1; i < g.length; i++) s += distance(g[i - 1], g[i]);
		return s;
	};
	var OfflineRouter = class OfflineRouter {
		g;
		out;
		len;
		ban = /* @__PURE__ */ new Set();
		only = /* @__PURE__ */ new Map();
		constructor(g) {
			this.g = g;
			this.out = g.nodes.map(() => []);
			this.len = g.edges.map((e) => len(e.g));
			g.edges.forEach((e, i) => this.out[e.a].push(i));
			g.bans.forEach((b) => this.ban.add(b.join()));
			g.only.forEach(([f, v, t]) => {
				const k = `${f},${v}`;
				if (!this.only.has(k)) this.only.set(k, /* @__PURE__ */ new Set());
				this.only.get(k).add(t);
			});
		}
		covers(p) {
			const b = this.g.bbox;
			return p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];
		}
		grid = null;
		/** Índice por celdas de unos 500 m para no recorrer toda la zona en cada búsqueda. */
		cells() {
			if (this.grid) return this.grid;
			const G = this.grid = /* @__PURE__ */ new Map(), C = OfflineRouter.CELL;
			this.g.edges.forEach((e, i) => {
				const hit = /* @__PURE__ */ new Set();
				for (let k = 1; k < e.g.length; k++) {
					const [A, B] = [e.g[k - 1], e.g[k]], x1 = Math.floor(Math.max(A[0], B[0]) / C), y1 = Math.floor(Math.max(A[1], B[1]) / C);
					for (let x = Math.floor(Math.min(A[0], B[0]) / C); x <= x1; x++) for (let y = Math.floor(Math.min(A[1], B[1]) / C); y <= y1; y++) hit.add(x + "," + y);
				}
				for (const h of hit) {
					const l = G.get(h);
					if (l) l.push(i);
					else G.set(h, [i]);
				}
			});
			return G;
		}
		static CELL = .005;
		snap(p) {
			const r = [], G = this.cells(), cx = Math.floor(p[0] / OfflineRouter.CELL), cy = Math.floor(p[1] / OfflineRouter.CELL), near = /* @__PURE__ */ new Set();
			for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (const i of G.get(x + "," + y) ?? []) near.add(i);
			for (const i of near) {
				const e = this.g.edges[i];
				let b = null;
				for (let k = 1; k < e.g.length; k++) {
					const q = project(p, e.g[k - 1], e.g[k]);
					if (q.dist < 400 && (!b || q.dist < b.dist)) b = {
						edge: i,
						seg: k,
						point: q.point,
						dist: q.dist
					};
				}
				if (b) r.push(b);
			}
			r.sort((x, y) => x.dist - y.dist);
			return r.filter((x) => x.dist <= r[0].dist + 5).slice(0, 4);
		}
		allowed(from, to) {
			const a = this.g.edges[from], b = this.g.edges[to];
			if (a.b !== b.a) return false;
			if (b.b === a.a && a.w === b.w && this.out[a.b].length > 1) return false;
			const o = this.only.get(`${a.w},${a.b}`);
			return !this.ban.has(`${a.w},${a.b},${b.w}`) && (!o || a.w === b.w || o.has(b.w));
		}
		route(from, to, prof, now = /* @__PURE__ */ new Date(), heading = null) {
			const near = this.snap(from), fwd = heading == null ? near : near.filter((s) => Math.abs(angleDiff(heading, bearing(this.g.edges[s.edge].g[s.seg - 1], this.g.edges[s.edge].g[s.seg]))) <= 100), S = fwd.length ? fwd : near, T = this.snap(to);
			if (!S.length || !T.length) return null;
			const E = this.g.edges, spd = (i) => Math.min(E[i].s, prof.maxSpeedKmh, 45) / 3.6, cost = /* @__PURE__ */ new Map(), prev = /* @__PURE__ */ new Map(), q = new Heap(), end = T[0].point, hs = /* @__PURE__ */ new Map(), hz = (n) => {
				let h = hs.get(n);
				if (h == null) hs.set(n, h = distance(this.g.nodes[n], end) / 12.5);
				return h;
			};
			const tail = (s) => len([s.point, ...E[s.edge].g.slice(s.seg)]), head = (t) => len([...E[t.edge].g.slice(0, t.seg), t.point]);
			const goal = new Map(T.map((t) => [t.edge, {
				t,
				m: head(t)
			}]));
			let best = 1e400, bestEnd = null;
			for (const s of S) {
				const G = goal.get(s.edge);
				if (G && G.m >= head(s)) {
					const c = (G.m - head(s)) / spd(s.edge);
					if (c < best) {
						best = c;
						bestEnd = {
							e: s.edge,
							t: G.t,
							direct: s
						};
					}
				}
				const c = tail(s) / spd(s.edge);
				if (c < (cost.get(s.edge) ?? 1e400)) {
					cost.set(s.edge, c);
					q.push(c + hz(E[s.edge].b), s.edge);
				}
			}
			const done = /* @__PURE__ */ new Set(), startOf = new Map(S.map((s) => [s.edge, s]));
			while (q.size) {
				const e = q.pop();
				if (done.has(e)) continue;
				done.add(e);
				const c = cost.get(e);
				if (c + hz(E[e].b) >= best) break;
				for (const f of this.out[E[e].b]) {
					if (!this.allowed(e, f)) continue;
					const pen = E[f].u ? 1.5 : 1;
					const G = goal.get(f);
					if (G) {
						const ct = c + G.m / spd(f) * pen;
						if (ct < best) {
							best = ct;
							bestEnd = {
								e,
								t: G.t
							};
						}
					}
					const nc = c + this.len[f] / spd(f) * pen;
					if (!done.has(f) && nc < (cost.get(f) ?? 1e400)) {
						cost.set(f, nc);
						prev.set(f, e);
						q.push(nc + hz(E[f].b), f);
					}
				}
			}
			if (!bestEnd) return null;
			const path = [];
			const geo = [], starts = [], used = [];
			const add = (e, g) => {
				starts.push(Math.max(0, geo.length - 1));
				used.push(e);
				geo.push(...geo.length ? g.slice(1) : g);
			};
			if (bestEnd.direct) {
				const s = bestEnd.direct;
				add(s.edge, [
					s.point,
					...E[s.edge].g.slice(s.seg, bestEnd.t.seg),
					bestEnd.t.point
				]);
			} else {
				for (let e = bestEnd.e; e != null; e = prev.get(e)) path.unshift(e);
				path.forEach((e, i) => {
					const s = startOf.get(e);
					add(e, i === 0 && s ? [s.point, ...E[e].g.slice(s.seg)] : E[e].g);
				});
				add(bestEnd.t.edge, [...E[bestEnd.t.edge].g.slice(0, bestEnd.t.seg), bestEnd.t.point]);
			}
			let dist = 0, dur = 0;
			used.forEach((e, i) => {
				const l = len(geo.slice(starts[i], (starts[i + 1] ?? geo.length - 1) + 1));
				dist += l;
				dur += l / Math.min(spd(e), prof.avgSpeedKmh / 3.6);
			});
			const warnings = [...new Set(used.filter((e) => E[e].u).map((e) => E[e].w))].map((w) => ({
				code: "OFFLINE_UNVERIFIED",
				message: "Acceso sin confirmar en los datos descargados",
				wayId: w,
				at: null,
				severity: "unverified"
			}));
			return {
				id: `off-${now.getTime()}`,
				geometry: geo,
				distanceM: dist,
				durationS: dur,
				maneuvers: this.maneuvers(used, starts, geo),
				stops: [from, to],
				offline: true,
				validation: {
					status: warnings.length ? "warnings" : "verified",
					profile: "MOPED_49CC_SPAIN",
					segments: used.length,
					checkedAt: this.g.builtAt,
					dataTimestamp: this.g.dataTimestamp,
					warnings
				}
			};
		}
		maneuvers(used, starts, geo) {
			const E = this.g.edges, m = [{
				kind: "depart",
				street: E[used[0]].n,
				index: 0,
				distanceM: 0
			}];
			let ring = 0, inRing = !!E[used[0]].r;
			for (let i = 1; i < used.length; i++) {
				const p = E[used[i - 1]], e = E[used[i]], ix = starts[i];
				if (e.r) {
					if (!inRing) {
						ring = m.push({
							kind: "roundabout",
							street: "",
							index: ix,
							distanceM: 0,
							exit: 0
						}) - 1;
						inRing = true;
					}
					if (e.x && m[ring]?.kind === "roundabout") m[ring].exit++;
					continue;
				}
				if (inRing) {
					inRing = false;
					if (m[ring]?.kind === "roundabout") m[ring].street = e.n;
					continue;
				}
				const t = angleDiff(bearing(geo[ix - 1], geo[ix]), bearing(geo[ix], geo[ix + 1] ?? geo[ix])), A = Math.abs(t), side = t > 0 ? "right" : "left";
				if (this.out[p.b].filter((k) => E[k].b !== p.a).length < 2 && p.n === e.n || A < 25 && p.n === e.n) continue;
				if (A < 25 && !e.n) continue;
				m.push({
					kind: A < 25 ? "continue" : A > 165 ? "uturn" : A > 125 ? `sharp_${side}` : A < 50 ? `slight_${side}` : side,
					street: e.n,
					index: ix,
					distanceM: 0
				});
			}
			m.push({
				kind: "arrive",
				street: "",
				index: geo.length - 1,
				distanceM: 0
			});
			m.forEach((x, i) => {
				if (m[i + 1]) x.distanceM = len(geo.slice(x.index, m[i + 1].index + 1));
			});
			return m;
		}
	};
	/** Ruta sin conexión con paradas y puntos de paso. */
	function planOffline(R, points, through, prof, heading = null) {
		let out = null;
		for (let i = 1; i < points.length; i++) {
			const r = R.route(points[i - 1], points[i], prof, /* @__PURE__ */ new Date(), i === 1 ? heading : null);
			if (!r) return null;
			if (!out) {
				out = r;
				continue;
			}
			const o = out;
			const base = out.geometry.length - 1, ms = out.maneuvers.slice(0, -1);
			if (!through[i - 1]) ms.push({
				kind: "stopover",
				street: "",
				index: base,
				distanceM: 0
			});
			ms.push(...r.maneuvers.slice(1).map((m) => ({
				...m,
				index: m.index + base
			})));
			const warnings = [...o.validation.warnings, ...r.validation.warnings];
			out = {
				...o,
				geometry: [...o.geometry, ...r.geometry.slice(1)],
				distanceM: o.distanceM + r.distanceM,
				durationS: o.durationS + r.durationS,
				maneuvers: ms,
				validation: {
					...o.validation,
					segments: o.validation.segments + r.validation.segments,
					warnings,
					status: warnings.length ? "warnings" : "verified"
				}
			};
		}
		return out && {
			...out,
			stops: points.filter((_, i) => !through[i])
		};
	}
	/** Puntos de forma para reconstruir un trazado guardado. */
	function shapePoints(g, n = 20) {
		const step = Math.max(1, (g.length - 1) / (n - 1)), r = [];
		for (let i = 0; i < n && Math.round(i * step) < g.length - 1; i++) r.push(g[Math.round(i * step)]);
		r.push(g[g.length - 1]);
		return r;
	}
	// packages/core/src/scoring.ts
	/** Fracción de la ruta que vuelve a pasar por una carretera ya usada (0 = nada repetido). */
	function repeatedRatio(segs) {
		const seen = /* @__PURE__ */ new Set();
		let rep = 0, tot = 0;
		for (const s of segs) for (let i = 1; i < s.shape.length; i++) {
			const a = s.shape[i - 1], b = s.shape[i], l = distance(a, b), k = [a, b].map((p) => p.map((v) => v.toFixed(5)).join()).sort().join("|");
			tot += l;
			if (seen.has(k)) rep += l;
			seen.add(k);
		}
		return tot ? rep / tot : 0;
	}
	/** Grados de curva por kilómetro, sin contar los giros cerrados propios de cruces urbanos. */
	function curviness(g) {
		let s = 0;
		for (let i = 2; i < g.length; i++) {
			const d = Math.abs(angleDiff(bearing(g[i - 2], g[i - 1]), bearing(g[i - 1], g[i])));
			if (d < 60 && distance(g[i - 1], g[i]) > 2) s += d;
		}
		return s / Math.max(.1, lineLength(g) / 1e3);
	}
	function rideScore(f, s) {
		const c = Math.min(1, f.curvesPerKm / 400), v = Math.min(1, f.villages / 3), p = Math.min(1, f.scenic / 4), calm = 1 - f.mainRoadRatio, off = Math.abs(f.distanceM - f.targetM) / f.targetM;
		const pref = {
			tranquila: calm,
			panoramica: p,
			curvas: c,
			pueblos: v,
			pasear: (calm + 1 - f.urbanRatio) / 2,
			descubrir: f.novelty,
			larga: (c + v + p) / 3
		}[s];
		return 100 * (.3 * Math.max(0, 1 - off * 2) + .25 * (1 - f.repeated) + .3 * pref + .15 * (1 - f.urbanRatio)) - 25 * f.unpavedRatio - Math.min(20, 5 * f.warnings);
	}
	const difficulty = (km, curves, unpaved) => {
		const x = km / 50 + curves / 350 + unpaved * 4;
		return x < 1.1 ? "Fácil" : x < 2.2 ? "Media" : "Exigente";
	};
	// packages/core/src/navigator.ts
	/** Puntos para recalcular. En un paseo se conserva el recorrido: se vuelve a él más adelante, no al final. */
	function reroutePoints(t, pos, along, keepShape) {
		const r = t.route, end = r.geometry[r.geometry.length - 1], points = [pos], through = [false], ahead = [];
		r.maneuvers.filter((m) => m.kind === "stopover").forEach((m) => {
			if (t.cum[m.index] > along) ahead.push({
				at: t.cum[m.index],
				p: r.geometry[m.index],
				th: false
			});
		});
		if (keepShape) {
			const left = t.total - along, step = Math.max(1500, left / 12);
			let next = along + Math.min(800, left / 2);
			for (let i = 0; i < r.geometry.length; i++) if (t.cum[i] >= next && t.cum[i] < t.total - 300) {
				ahead.push({
					at: t.cum[i],
					p: r.geometry[i],
					th: true
				});
				next = t.cum[i] + step;
			}
		}
		ahead.sort((a, b) => a.at - b.at).slice(0, 22).forEach((x) => {
			points.push(x.p);
			through.push(x.th);
		});
		points.push(end);
		through.push(false);
		return {
			points,
			through
		};
	}
	var Navigator = class {
		state;
		tracker;
		gps = new GpsFilter();
		cam = new FollowCamera();
		gate = new RerouteGate();
		voice;
		d;
		keep;
		trip;
		lastT = 0;
		lost = false;
		ended = false;
		constructor(route, d, o) {
			this.d = d;
			this.keep = o.keepShape;
			this.tracker = new RouteTracker(route);
			this.voice = new VoiceGuide(o.lang);
			this.trip = {
				startedAt: o.now,
				endedAt: o.now,
				distanceM: 0,
				movingS: 0,
				track: [],
				completed: false
			};
			this.state = {
				route,
				position: null,
				progress: null,
				camera: null,
				gps: "searching",
				offRoute: false,
				rerouting: false,
				blocked: null,
				arrived: false
			};
		}
		push(f) {
			if (this.ended) return;
			const p = this.gps.push(f);
			if (!p) return this.tick(f.time);
			this.lost = false;
			this.record(p);
			const pr = this.tracker.update(p), off = this.tracker.isOffRoute(p, pr), was = this.state.offRoute;
			this.state = {
				...this.state,
				position: p,
				progress: pr,
				camera: this.cam.update(p, off ? null : pr),
				gps: this.gps.status(f.time),
				offRoute: off
			};
			if (off) {
				if (!was) this.d.speak(phrases(this.voice.lang).off);
				this.reroute(p, pr, f.time);
			} else {
				if (was) this.state.blocked = null;
				const s = pr.offsetM < 40 || pr.arrived ? this.voice.update(pr, p.speed) : null;
				if (s) this.d.speak(s);
				if (pr.arrived) {
					this.state.arrived = true;
					this.d.onChange();
					return this.stop(f.time, true);
				}
			}
			this.d.onChange();
		}
		/** Llamar cada segundo para detectar la pérdida de señal aunque no lleguen lecturas. */
		tick(now) {
			if (this.ended) return;
			const s = this.gps.status(now);
			if (s === "lost" && !this.lost) {
				this.lost = true;
				this.d.speak(phrases(this.voice.lang).gpsLost);
			}
			if (s !== this.state.gps) {
				this.state = {
					...this.state,
					gps: s
				};
				this.d.onChange();
			}
		}
		async reroute(p, pr, now) {
			if (!this.gate.tryStart(now)) return;
			const L = phrases(this.voice.lang);
			if (!this.state.rerouting && !this.state.blocked) this.d.speak(L.recalc);
			this.state = {
				...this.state,
				rerouting: true
			};
			const t0 = Date.now();
			try {
				const r = await this.d.reroute({
					...reroutePoints(this.tracker, p.point, pr.alongM, this.keep),
					...p.heading != null && p.speed > 2 ? { heading: p.heading } : {}
				});
				if (this.ended) return;
				this.tracker = new RouteTracker(r);
				this.voice.reset();
				this.state = {
					...this.state,
					route: r,
					progress: this.tracker.update(this.state.position ?? p),
					offRoute: false,
					rerouting: false,
					blocked: null
				};
				this.gate.finish(now + Date.now() - t0, true);
			} catch (e) {
				if (this.ended) return;
				if ((e.code === "NO_LEGAL_ROUTE" || e.code === "NO_ROUTE") && !this.state.blocked) this.d.speak(L.noRoute);
				this.state = {
					...this.state,
					rerouting: false,
					blocked: e instanceof Error ? e.message : "No se pudo recalcular"
				};
				this.gate.finish(now + Date.now() - t0, false);
			}
			this.d.onChange();
		}
		record(p) {
			const l = this.trip.track[this.trip.track.length - 1], m = l ? distance(l, p.point) : 0;
			if (!l || m > 8) {
				this.trip.track.push(p.point);
				this.trip.distanceM += m;
			}
			if (this.lastT && p.speed > 0) this.trip.movingS += Math.min(10, (p.time - this.lastT) / 1e3);
			this.lastT = p.time;
		}
		repeat() {
			const pr = this.state.progress, t = this.voice.repeat();
			if (t) this.d.speak(t);
			else if (pr?.next) {
				const L = phrases(this.voice.lang);
				this.d.speak(`${L.dist(pr.distanceToNextM)}, ${L.act(pr.next)}.`);
			}
		}
		stop(now, completed = false) {
			if (this.ended) return;
			this.ended = true;
			this.trip.endedAt = now;
			this.trip.completed = completed;
			this.d.onFinish(this.trip);
		}
	};
	/** GPX estándar para compartir. */
	function toGpx(name, g, stops = []) {
		const x = (s) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
		return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="49CC GPS Master" xmlns="http://www.topografix.com/GPX/1/1"><metadata><name>${x(name)}</name></metadata>${stops.map((s, i) => `<wpt lat="${s[1]}" lon="${s[0]}"><name>${i + 1}</name></wpt>`).join("")}<trk><name>${x(name)}</name><trkseg>${g.map((p) => `<trkpt lat="${p[1]}" lon="${p[0]}"/>`).join("")}</trkseg></trk></gpx>`;
	}
	// packages/core/src/mapstyle.ts
	const DEFAULT_TILES = {
		tiles: "https://tiles.openfreemap.org/planet",
		glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf"
	};
	function mapStyle(v, t = DEFAULT_TILES) {
		const x = v === "explore", c = x ? {
			bg: "#14181a",
			green: "#1c2b22",
			urban: "#1b1f22",
			water: "#17384a",
			minor: "#3a4247",
			mid: "#5b6469",
			main: "#8b8378",
			banned: "#4a2f35",
			text: "#e9e4db",
			halo: "#101315",
			track: "#4b5a45"
		} : {
			bg: "#0c0d0f",
			green: "#111713",
			urban: "#121418",
			water: "#12242f",
			minor: "#33383f",
			mid: "#545b65",
			main: "#7d8590",
			banned: "#3c2529",
			text: "#f1f2f4",
			halo: "#0a0b0c",
			track: "#262a2f"
		};
		const w = (a, b, d) => [
			"interpolate",
			["exponential", 1.5],
			["zoom"],
			8,
			a,
			14,
			b,
			18,
			d
		], src = { source: "omt" }, name = [
			"coalesce",
			["get", "name:es"],
			["get", "name"]
		];
		const road = (id, cls, color, width, minzoom) => ({
			id,
			type: "line",
			...src,
			"source-layer": "transportation",
			minzoom,
			filter: [
				"in",
				["get", "class"],
				["literal", cls]
			],
			layout: {
				"line-cap": "round",
				"line-join": "round"
			},
			paint: {
				"line-color": color,
				"line-width": width
			}
		});
		const town = (id, cls, minzoom, size) => ({
			id,
			type: "symbol",
			...src,
			"source-layer": "place",
			minzoom,
			filter: [
				"in",
				["get", "class"],
				["literal", cls]
			],
			layout: {
				"text-field": name,
				"text-font": ["Noto Sans Bold"],
				"text-size": size,
				"text-max-width": 8
			},
			paint: {
				"text-color": c.text,
				"text-halo-color": c.halo,
				"text-halo-width": 1.6
			}
		});
		return {
			version: 8,
			name: `49CC ${v}`,
			glyphs: t.glyphs,
			sources: { omt: {
				type: "vector",
				url: t.tiles,
				attribution: "© OpenMapTiles © OpenStreetMap"
			} },
			layers: [
				{
					id: "bg",
					type: "background",
					paint: { "background-color": c.bg }
				},
				{
					id: "green",
					type: "fill",
					...src,
					"source-layer": "landcover",
					filter: [
						"in",
						["get", "class"],
						["literal", [
							"wood",
							"grass",
							"farmland"
						]]
					],
					paint: {
						"fill-color": c.green,
						"fill-opacity": x ? .9 : .6
					}
				},
				{
					id: "urban",
					type: "fill",
					...src,
					"source-layer": "landuse",
					filter: [
						"in",
						["get", "class"],
						["literal", [
							"residential",
							"commercial",
							"industrial"
						]]
					],
					paint: { "fill-color": c.urban }
				},
				{
					id: "water",
					type: "fill",
					...src,
					"source-layer": "water",
					paint: { "fill-color": c.water }
				},
				{
					id: "river",
					type: "line",
					...src,
					"source-layer": "waterway",
					paint: {
						"line-color": c.water,
						"line-width": w(.4, x ? 2 : 1.2, 5)
					}
				},
				{
					id: "building",
					type: "fill",
					...src,
					"source-layer": "building",
					minzoom: 15,
					paint: { "fill-color": "#1d2127" }
				},
				...x ? [road("track", ["track"], c.track, w(0, 1, 3), 13)] : [],
				road("minor", ["minor", "service"], c.minor, w(0, 1.6, 13), 12),
				road("mid", ["tertiary"], c.mid, w(.6, 3, 17), 9),
				road("main", ["primary", "secondary"], c.main, w(1, 3.8, 20), 7),
				road("banned", ["motorway", "trunk"], c.banned, w(1, 4, 20), 6),
				{
					id: "road-name",
					type: "symbol",
					...src,
					"source-layer": "transportation_name",
					minzoom: 12.5,
					filter: [
						"!=",
						["get", "class"],
						"path"
					],
					layout: {
						"symbol-placement": "line",
						"text-field": [
							"coalesce",
							name,
							["get", "ref"]
						],
						"text-font": ["Noto Sans Regular"],
						"text-size": x ? 11 : 13
					},
					paint: {
						"text-color": "#c9ced4",
						"text-halo-color": c.halo,
						"text-halo-width": 1.5
					}
				},
				...x ? [{
					id: "peak",
					type: "symbol",
					...src,
					"source-layer": "mountain_peak",
					minzoom: 11,
					layout: {
						"text-field": name,
						"text-font": ["Noto Sans Italic"],
						"text-size": 11
					},
					paint: {
						"text-color": "#b9a98c",
						"text-halo-color": c.halo,
						"text-halo-width": 1.2
					}
				}, {
					id: "water-name",
					type: "symbol",
					...src,
					"source-layer": "water_name",
					minzoom: 10,
					layout: {
						"text-field": name,
						"text-font": ["Noto Sans Italic"],
						"text-size": 12
					},
					paint: {
						"text-color": "#7fb4cd",
						"text-halo-color": c.halo,
						"text-halo-width": 1.2
					}
				}] : [],
				town("hamlet", ["hamlet", "suburb"], 12.5, 11),
				town("village", ["village"], x ? 9.5 : 10.5, x ? 14 : 12),
				town("town", ["town"], 8, 15),
				town("city", ["city"], 5, 18)
			]
		};
	}
	exports.DEFAULT_PROFILE = DEFAULT_PROFILE;
	exports.DEFAULT_TILES = DEFAULT_TILES;
	exports.FollowCamera = FollowCamera;
	exports.GpsFilter = GpsFilter;
	exports.LEGAL_MAX_KMH = LEGAL_MAX_KMH;
	exports.Navigator = Navigator;
	exports.OfflineRouter = OfflineRouter;
	exports.RerouteGate = RerouteGate;
	exports.RouteTracker = RouteTracker;
	exports.VoiceGuide = VoiceGuide;
	exports.accessTag = accessTag;
	exports.angleDiff = angleDiff;
	exports.bearing = bearing;
	exports.cumulative = cumulative;
	exports.curviness = curviness;
	exports.decodePolyline = decodePolyline;
	exports.destination = destination;
	exports.difficulty = difficulty;
	exports.distance = distance;
	exports.encodePolyline = encodePolyline;
	exports.evaluateBarrier = evaluateBarrier;
	exports.evaluateWay = evaluateWay;
	exports.instruction = instruction;
	exports.isOpenFor = isOpenFor;
	exports.isRoundaboutExit = isRoundaboutExit;
	exports.kmh = kmh;
	exports.lineLength = lineLength;
	exports.mapStyle = mapStyle;
	exports.onewayState = onewayState;
	exports.phrases = phrases;
	exports.planOffline = planOffline;
	exports.project = project;
	exports.repeatedRatio = repeatedRatio;
	exports.reroutePoints = reroutePoints;
	exports.restrictionValue = restrictionValue;
	exports.rideScore = rideScore;
	exports.shapePoints = shapePoints;
	exports.toGpx = toGpx;
	exports.validateRoute = validateRoute;
	return exports;
})({});
