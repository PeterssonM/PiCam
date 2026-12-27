#include "draw.hpp"
#include <array>
#include <cassert>
#include <cstdio>
#include <cstdlib>
int main(int n, char **a)
{
	setenv("TZ", "Europe/Stockholm", 1);
	assert(when(1798406465000) == "2026-12-27 22:21:05");
	assert(when(1782594065000) == "2026-06-27 23:01:05");
	assert(when(-1) == "Time not set");
	assert(!counts(true, 3999) && counts(true, 4000) && !counts(false, 4000));
	int k = 0;
	std::string s;
	for (int ms : { 33, 40, 50, 60, 70, 80, 90, 100, 90, 80, 70, 60, 50, 40, 33 })
		s += '0' + (k = night(ms / 1000.0, k));
	assert(s == "001122333221100");
	const std::string all_of_it = std::string("2026-12-27 22:21:05  3280") + TIMES + "2464  30 fps  Movement  Night mode 3";
	for (auto [w, h, stride] : { std::array{ 1640u, 1232u, 1664u }, { 1920u, 1080u, 1920u }, { 1280u, 720u, 1280u }, { 640u, 480u, 640u }, { 3280u, 2464u, 3328u } }) {
		const size_t all = size_t(stride) * h * 3 / 2;
		std::vector<uint8_t> p(all + 64, 170);
		Text t;
		t.prepare(h);
		t.draw({ p.data(), all, w, h, stride }, all_of_it);
		assert(t.room({ p.data(), all, w, h, stride }) >= all_of_it.size());
		size_t white = 0, changed = 0;
		for (size_t i = 0; i < all; i++) {
			white += p[i] > 180, changed += p[i] != 170;
			if (i < size_t(stride) * h) {
				assert(i / stride > h * 9 / 10 || p[i] == 170);
				assert(i % stride < w || p[i] == 170);
			}
		}
		assert(white > 500 && changed < all / 20);
		for (size_t i = all; i < p.size(); i++)
			assert(p[i] == 170);
		t.draw({ p.data(), all, w, h, stride }, std::string(400, 'M'));
		for (size_t i = all; i < p.size(); i++)
			assert(p[i] == 170);
		t.draw({ p.data(), all - 1, w, h, stride }, "x");
		if (n > 1 && w == 1640) {
			std::fill(p.begin(), p.end(), 170);
			t.draw({ p.data(), all, w, h, stride }, all_of_it);
			FILE *f = fopen(a[1], "wb");
			fprintf(f, "P5 %u %u 255\n", stride, h);
			fwrite(p.data(), 1, size_t(stride) * h, f);
			fclose(f);
		}
	}
	puts("camera text: ok");
}
