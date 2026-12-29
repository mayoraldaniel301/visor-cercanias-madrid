use wasm_bindgen::prelude::*;

const EARTH_RADIUS_M: f64 = 6_371_000.0;
const MADRID_REF_LAT_RAD: f64 = 40.40_f64 * std::f64::consts::PI / 180.0;

#[inline]
pub fn latlon_to_xy_m(lat: f64, lon: f64) -> (f64, f64) {
    let x = lon.to_radians() * EARTH_RADIUS_M * MADRID_REF_LAT_RAD.cos();
    let y = lat.to_radians() * EARTH_RADIUS_M;
    (x, y)
}

#[inline]
pub fn xy_m_to_latlon(x: f64, y: f64) -> (f64, f64) {
    let lat = (y / EARTH_RADIUS_M).to_degrees();
    let lon = (x / (EARTH_RADIUS_M * MADRID_REF_LAT_RAD.cos())).to_degrees();
    (lat, lon)
}

pub fn haversine_m(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> f64 {
    let p1 = lat1.to_radians();
    let p2 = lat2.to_radians();
    let dp = (lat2 - lat1).to_radians();
    let dl = (lon2 - lon1).to_radians();
    let a = (dp * 0.5).sin().powi(2) + p1.cos() * p2.cos() * (dl * 0.5).sin().powi(2);
    2.0 * EARTH_RADIUS_M * a.sqrt().min(1.0).asin()
}

#[inline]
fn segment_bearing_deg(ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    let dx = bx - ax;
    let dy = by - ay;
    if dx.abs() < 1e-9 && dy.abs() < 1e-9 {
        return 0.0;
    }
    let rad = dx.atan2(dy);
    (rad.to_degrees() + 360.0) % 360.0
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ProjectionResult {
    pub lat: f64,
    pub lon: f64,
    pub dist_m: f64,
    pub vertex_idx: usize,
    pub cum_dist_m: f64,
    pub bearing_deg: f64,
}

/// Proyecta un punto `(target_lat, target_lon)` sobre una polilínea `[lat0, lon0, lat1, lon1, ...]`
/// manteniendo el índice de vértice estrictamente monótono (`>= min_vertex_idx`).
/// Evita saltos a ramas erróneas en líneas con lazo (como la C7).
pub fn project_sequential_monotonic(
    poly_flat: &[f64],
    target_lat: f64,
    target_lon: f64,
    min_vertex_idx: usize,
    max_lookahead_segments: Option<usize>,
) -> Option<ProjectionResult> {
    let n_pts = poly_flat.len() / 2;
    if n_pts < 2 {
        return None;
    }
    let max_seg = n_pts - 2;
    let start_seg = min_vertex_idx.min(max_seg);
    let end_seg = match max_lookahead_segments {
        Some(k) => (start_seg + k).min(max_seg),
        None => max_seg,
    };

    // Distancia acumulada hasta start_seg
    let mut cum_before = 0.0_f64;
    for i in 0..start_seg {
        let (ax, ay) = latlon_to_xy_m(poly_flat[i * 2], poly_flat[i * 2 + 1]);
        let (bx, by) = latlon_to_xy_m(poly_flat[(i + 1) * 2], poly_flat[(i + 1) * 2 + 1]);
        cum_before += ((bx - ax).powi(2) + (by - ay).powi(2)).sqrt();
    }

    let (px, py) = latlon_to_xy_m(target_lat, target_lon);
    let mut best: Option<ProjectionResult> = None;
    let mut running_cum = cum_before;

    for seg in start_seg..=end_seg {
        let (ax, ay) = latlon_to_xy_m(poly_flat[seg * 2], poly_flat[seg * 2 + 1]);
        let (bx, by) = latlon_to_xy_m(poly_flat[(seg + 1) * 2], poly_flat[(seg + 1) * 2 + 1]);
        let vx = bx - ax;
        let vy = by - ay;
        let len2 = vx * vx + vy * vy;
        let seg_len = len2.sqrt();

        let t = if len2 > 1e-9 {
            (((px - ax) * vx + (py - ay) * vy) / len2).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let proj_x = ax + t * vx;
        let proj_y = ay + t * vy;
        let (proj_lat, proj_lon) = xy_m_to_latlon(proj_x, proj_y);
        let dist_m = haversine_m(target_lat, target_lon, proj_lat, proj_lon);

        let candidate = ProjectionResult {
            lat: proj_lat,
            lon: proj_lon,
            dist_m,
            vertex_idx: seg,
            cum_dist_m: running_cum + t * seg_len,
            bearing_deg: segment_bearing_deg(ax, ay, bx, by),
        };

        if best.map_or(true, |b| candidate.dist_m < b.dist_m) {
            best = Some(candidate);
        }
        running_cum += seg_len;
    }

    best
}

pub fn interpolate_along_polyline(poly_flat: &[f64], target_dist_m: f64) -> Option<ProjectionResult> {
    let n_pts = poly_flat.len() / 2;
    if n_pts < 2 {
        return None;
    }
    let d_target = target_dist_m.max(0.0);
    let mut running_cum = 0.0_f64;

    for seg in 0..(n_pts - 1) {
        let (ax, ay) = latlon_to_xy_m(poly_flat[seg * 2], poly_flat[seg * 2 + 1]);
        let (bx, by) = latlon_to_xy_m(poly_flat[(seg + 1) * 2], poly_flat[(seg + 1) * 2 + 1]);
        let vx = bx - ax;
        let vy = by - ay;
        let seg_len = (vx * vx + vy * vy).sqrt();

        if running_cum + seg_len >= d_target || seg == n_pts - 2 {
            let t = if seg_len > 1e-6 {
                ((d_target - running_cum) / seg_len).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let (lat, lon) = xy_m_to_latlon(ax + t * vx, ay + t * vy);
            return Some(ProjectionResult {
                lat,
                lon,
                dist_m: 0.0,
                vertex_idx: seg,
                cum_dist_m: running_cum + t * seg_len,
                bearing_deg: segment_bearing_deg(ax, ay, bx, by),
            });
        }
        running_cum += seg_len;
    }
    None
}

/// Entrada `queries_flat`: tripletes `[lat, lon, min_vertex_idx]`
/// Salida: sextupletes `[proj_lat, proj_lon, dist_m, vertex_idx, cum_dist_m, bearing_deg]`
#[wasm_bindgen]
pub fn project_batch_f64(poly_flat: &[f64], queries_flat: &[f64]) -> Vec<f64> {
    let n_q = queries_flat.len() / 3;
    let mut out = Vec::with_capacity(n_q * 6);
    for i in 0..n_q {
        let lat = queries_flat[i * 3];
        let lon = queries_flat[i * 3 + 1];
        let min_idx = queries_flat[i * 3 + 2].max(0.0) as usize;
        if let Some(res) = project_sequential_monotonic(poly_flat, lat, lon, min_idx, None) {
            out.push(res.lat);
            out.push(res.lon);
            out.push(res.dist_m);
            out.push(res.vertex_idx as f64);
            out.push(res.cum_dist_m);
            out.push(res.bearing_deg);
        } else {
            out.extend_from_slice(&[lat, lon, 999_999.0, min_idx as f64, 0.0, 0.0]);
        }
    }
    out
}

#[wasm_bindgen]
pub fn interpolate_at_distance(poly_flat: &[f64], target_dist_m: f64) -> Vec<f64> {
    if let Some(res) = interpolate_along_polyline(poly_flat, target_dist_m) {
        vec![res.lat, res.lon, res.bearing_deg, res.vertex_idx as f64, res.cum_dist_m]
    } else {
        vec![]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn synthetic_loop_c7_monotonic_projection_avoids_wrong_branch() {
        // Polilínea sintética en lazo (tipo C7):
        // Tramo 0->1 pasa cerca de (40.4200, -3.7000), da un rodeo hacia el norte/este,
        // y en el tramo 4->5 vuelve a cruzar cerca de (40.4200, -3.7000).
        let poly = [
            40.4100, -3.7000, // 0
            40.4300, -3.7000, // 1 (pasa por 40.4200, -3.7000)
            40.4350, -3.6800, // 2
            40.4200, -3.6750, // 3
            40.4200, -3.6900, // 4
            40.4200, -3.7100, // 5 (vuelve a cruzar por ~40.4200, -3.7000)
        ];

        // Punto cerca del cruce, pero ligeramente más cercano al tramo 0->1 (10 m al este)
        // que al tramo 4->5 (18 m al norte), estando el tren ya en la rama 4->5.
        let train_lat = 40.42016; // ~17.8 m al norte de 40.4200
        let train_lon = -3.70010; // ~8.5 m al oeste de -3.7000

        // Si buscáramos globalmente desde 0, elegiría el vértice 0 (error de ~35-40% de ruta):
        let global_res = project_sequential_monotonic(&poly, train_lat, train_lon, 0, None).unwrap();
        assert_eq!(global_res.vertex_idx, 0);

        // Con índice de vértice monótono (min_vertex_idx = 4), permanece en la rama 4->5:
        let mono_res = project_sequential_monotonic(&poly, train_lat, train_lon, 4, None).unwrap();
        assert_eq!(mono_res.vertex_idx, 4);
        assert!(mono_res.dist_m <= 25.0, "dist_m={}", mono_res.dist_m);
        assert!(mono_res.cum_dist_m > global_res.cum_dist_m + 3000.0);
        // Rumbo hacia el oeste (~270°)
        assert!((mono_res.bearing_deg - 270.0).abs() < 2.0, "bearing={}", mono_res.bearing_deg);
    }

    #[test]
    fn intermediate_positions_within_25m_and_tangent_bearing() {
        let poly = [
            40.4000, -3.6900,
            40.4100, -3.6900, // norte (0°)
            40.4100, -3.6800, // este (90°)
        ];
        let p1 = project_sequential_monotonic(&poly, 40.4050, -3.69015, 0, None).unwrap();
        assert!(p1.dist_m <= 25.0);
        assert!(p1.bearing_deg < 2.0 || p1.bearing_deg > 358.0);

        let p2 = project_sequential_monotonic(&poly, 40.41015, -3.6850, p1.vertex_idx, None).unwrap();
        assert_eq!(p2.vertex_idx, 1);
        assert!(p2.dist_m <= 25.0);
        assert!((p2.bearing_deg - 90.0).abs() < 2.0);
    }

    #[test]
    fn interpolate_along_polyline_matches_distance() {
        let poly = [40.4000, -3.6900, 40.4100, -3.6900];
        let res = interpolate_along_polyline(&poly, 550.0).unwrap();
        assert!((res.cum_dist_m - 550.0).abs() < 1e-3);
        assert!(res.lat > 40.404 && res.lat < 40.406);
    }
}
