// Adapter for the Ganesh triangulator in Skia m124. No renderer or GPU context
#include "include/core/SkPath.h"
#include "src/gpu/ganesh/GrEagerVertexAllocator.h"
#include "src/gpu/ganesh/geometry/GrTriangulator.h"
#include <cstdint>
#include <cstdlib>
#include <memory>
#include <cstddef>

namespace {
class Buffer final : public GrEagerVertexAllocator {
public:
    std::unique_ptr<SkPoint[]> points;
    int capacity = 0;

    void* lock(size_t stride, int count) override {
        if (stride != sizeof(SkPoint) || count <= 0) std::abort();
        if (count > capacity) {
            points.reset(new SkPoint[count]);
            capacity = count;
        }
        return points.get();
    }

    void unlock(int actual) override {
        if (actual < 0 || actual > capacity) std::abort();
    }
};
}

extern "C" SkPath* make_path(const double* xy, size_t n, const uint32_t* holes, size_t h, bool even_odd) {
    auto path = std::make_unique<SkPath>();
    path->setFillType(even_odd ? SkPathFillType::kEvenOdd : SkPathFillType::kWinding);
    for (size_t i = 0, start = 0; i <= h; ++i) {
        size_t end = i == h ? n : holes[i];
        if (end > n || end < start) std::abort();
        if (start < end) {
            path->moveTo(xy[2 * start], xy[2 * start + 1]);
            for (size_t j = start + 1; j < end; ++j) path->lineTo(xy[2 * j], xy[2 * j + 1]);
            path->close();
        }
        start = end;
    }
    path->getBounds();
    return path.release();
}

extern "C" void drop_path(SkPath* path) { delete path; }
extern "C" Buffer* make_buffer() { return new Buffer; }
extern "C" void drop_buffer(Buffer* buffer) { delete buffer; }

extern "C" int skia_triangles(const SkPath* path, Buffer* buffer, const SkPoint** out) {
    static_assert(sizeof(SkPoint) == 2 * sizeof(float) && offsetof(SkPoint, fY) == sizeof(float));
    bool linear = false;
    int count = GrTriangulator::PathToTriangles(*path, 0, path->getBounds(), buffer, &linear);
    if (count < 0 || count > buffer->capacity) std::abort();
    *out = buffer->points.get();
    return count;
}

extern "C" size_t buffer_bytes(const Buffer* buffer) {
    return buffer->capacity * sizeof(SkPoint);
}
