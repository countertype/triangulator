// Time earstrip (https://github.com/GLMap/earstrip) on the polygons of tiles.bin, by size, as triangle
// lists, and write the times where examples/bench_lean.rs looks for them. Built and run by
// tools/bench-earstrip.sh, which fetches earstrip's header: it isn't part of this repository
//
//     earstrip-bench tiles.bin runs out.tsv
#include "earstrip.hpp"
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iterator>
#include <vector>

struct Polygon { std::vector<double> data; std::vector<uint32_t> holes; double area; };

int main(int argc, char **argv) {
    if (argc < 4) { fprintf(stderr, "usage: %s tiles.bin runs out.tsv\n", argv[0]); return 2; }
    std::ifstream file(argv[1], std::ios::binary);
    std::vector<char> bytes((std::istreambuf_iterator<char>(file)), {});
    std::vector<Polygon> polygons;
    for (size_t at = 0; at < bytes.size();) {
        uint32_t n, h; double evenodd;
        memcpy(&n, &bytes[at], 4); memcpy(&h, &bytes[at + 4], 4); memcpy(&evenodd, &bytes[at + 8], 8);
        at += 24;
        Polygon p; p.area = evenodd; p.holes.resize(h); p.data.resize(2 * n);
        if (h) memcpy(p.holes.data(), &bytes[at], 4 * h);
        at += 4 * h;
        memcpy(p.data.data(), &bytes[at], 16 * n);
        at += 16 * n;
        polygons.push_back(std::move(p));
    }
    const int runs = atoi(argv[2]);
    earstrip::Triangulator<uint32_t> triangulator;
    triangulator.setTriangleList(true);

    // do the triangles of each polygon add up to its area?
    size_t off = 0;
    for (const auto &p : polygons) {
        triangulator.run(p.data.data(), p.data.size() / 2, 2, p.holes.data(), p.holes.size());
        const auto &t = triangulator.triangleList();
        const auto &extra = triangulator.extraPoints();
        const size_t n = p.data.size() / 2;
        auto at = [&](uint32_t i, int k) { return i < n ? p.data[2 * i + k] : extra[2 * (i - n) + k]; };
        double sum = 0;
        for (size_t i = 0; i + 2 < t.size(); i += 3)
            sum += std::fabs((at(t[i + 1], 0) - at(t[i], 0)) * (at(t[i + 2], 1) - at(t[i], 1)) - (at(t[i + 1], 1) - at(t[i], 1)) * (at(t[i + 2], 0) - at(t[i], 0))) / 2;
        if (std::fabs(sum - p.area) > 1e-7 * std::fmax(1.0, p.area)) off++;
    }
    fprintf(stderr, "earstrip: %zu of %zu polygons with an area that differs\n", off, polygons.size());

    struct Group { const char *name; size_t lo, hi; bool holes; };
    const Group groups[] = {{"3-4", 3, 4, false}, {"5-8", 5, 8, false}, {"9-12", 9, 12, false}, {"13-16", 13, 16, false}, {"17-24", 17, 24, false},
                            {"25-40", 25, 40, false}, {"41-80", 41, 80, false}, {"81+", 81, SIZE_MAX, false},
                            {"holes, up to 80", 3, 80, true}, {"holes, 81+", 81, SIZE_MAX, true}};
    FILE *out = fopen(argv[3], "w");
    size_t sink = 0;
    for (const auto &g : groups) {
        std::vector<const Polygon *> set;
        for (const auto &p : polygons) {
            const size_t n = p.data.size() / 2;
            if (n >= g.lo && n <= g.hi && !p.holes.empty() == g.holes) set.push_back(&p);
        }
        double best = 1e300;
        for (int r = 0; r < runs; r++) {
            const auto start = std::chrono::steady_clock::now();
            for (const auto *p : set) {
                triangulator.run(p->data.data(), p->data.size() / 2, 2, p->holes.data(), p->holes.size());
                sink += triangulator.triangleList().size();
            }
            best = std::min(best, std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count());
        }
        fprintf(out, "%s\t%.4f\n", g.name, best);
    }
    fclose(out);
    return sink == 1;
}
