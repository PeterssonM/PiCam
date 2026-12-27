#pragma once
#include <algorithm>
#include <cstdint>
#include <ctime>
#include <string>
#include <vector>

extern "C" const uint8_t picam_letters[];
constexpr unsigned WIDE = 40, TALL = 80, FIRST = 32, LETTERS = 96;
constexpr char TIMES = 127;

struct Picture {
	uint8_t *data;
	size_t size;
	unsigned w, h, stride;
	bool fits() const { return data && w >= 320 && h >= 240 && stride >= w && size >= size_t(stride) * h * 3 / 2; }
};

class Text {
public:
	void prepare(unsigned picture_h)
	{
		tall_ = std::max(16u, picture_h / 36) & ~1u, wide_ = tall_ * WIDE / TALL;
		letters_.assign(size_t(LETTERS) * tall_ * wide_, 0);
		for (unsigned n = 0; n < LETTERS; n++)
			for (unsigned y = 0; y < tall_; y++)
				for (unsigned x = 0; x < wide_; x++)
					letters_[(size_t(n) * tall_ + y) * wide_ + x] = shrunk(picam_letters + n * WIDE * TALL, x, y);
	}
	unsigned room(Picture const &p) const { return (p.w - 2 * gap() - 2 * pad()) / wide_; }
	void draw(Picture const &p, std::string const &s) const
	{
		if (!tall_ || !p.fits())
			return;
		const unsigned gap = this->gap(), pad = this->pad(), n = std::min<size_t>(s.size(), room(p));
		const unsigned x0 = gap, y0 = (p.h - gap - tall_) & ~1u, w = (n * wide_ + 2 * pad + 1) & ~1u;
		for (unsigned y = 0; y < tall_; y++) {
			uint8_t *row = p.data + size_t(y0 + y) * p.stride + x0;
			for (unsigned x = 0; x < w; x++)
				row[x] = 16 + row[x] * 5 / 16;
			for (unsigned i = 0; i < n; i++) {
				const unsigned c = uint8_t(s[i]) - FIRST;
				if (c == 0 || c >= LETTERS)
					continue;
				uint8_t const *from = &letters_[(size_t(c) * tall_ + y) * wide_];
				uint8_t *to = row + pad + i * wide_;
				for (unsigned x = 0; x < wide_; x++)
					to[x] += (235 - to[x]) * from[x] / 255;
			}
		}
		for (unsigned plane = 0; plane < 2; plane++) {
			uint8_t *c = p.data + size_t(p.stride) * p.h + plane * (size_t(p.stride / 2) * (p.h / 2));
			for (unsigned y = y0 / 2; y < (y0 + tall_) / 2; y++)
				for (unsigned x = x0 / 2; x < (x0 + w) / 2; x++)
					c[size_t(y) * (p.stride / 2) + x] = 128 + (c[size_t(y) * (p.stride / 2) + x] - 128) / 4;
		}
	}

private:
	unsigned gap() const { return (tall_ / 3 + 1) & ~1u; }
	unsigned pad() const { return (wide_ / 2 + 1) & ~1u; }
	uint8_t shrunk(uint8_t const *from, unsigned x, unsigned y) const
	{
		const double sx = double(WIDE) / wide_, sy = double(TALL) / tall_;
		double sum = 0, all = 0;
		for (unsigned v = y * sy; v < TALL && v < (y + 1) * sy; v++)
			for (unsigned u = x * sx; u < WIDE && u < (x + 1) * sx; u++) {
				const double part = (std::min<double>(u + 1, (x + 1) * sx) - std::max<double>(u, x * sx)) *
									(std::min<double>(v + 1, (y + 1) * sy) - std::max<double>(v, y * sy));
				sum += part * from[v * WIDE + u], all += part;
			}
		return all > 0 ? uint8_t(sum / all + 0.5) : 0;
	}
	unsigned tall_ = 0, wide_ = 0;
	std::vector<uint8_t> letters_;
};

inline std::string when(int64_t ms)
{
	if (ms < 0)
		return "Time not set";
	const time_t s = ms / 1000;
	struct tm t {};
	char b[32];
	return localtime_r(&s, &t) && strftime(b, sizeof b, "%Y-%m-%d %H:%M:%S", &t) ? b : "Time not set";
}
inline bool counts(bool moving, int64_t ms)
{
	return moving && ms >= 4000;
}
inline int night(double step, int was)
{
	int now = 0, stay = 0;
	for (double x : { 0.045, 0.065, 0.085 })
		now += step > x, stay += step > x - 0.003;
	return std::clamp(was, now, stay);
}
