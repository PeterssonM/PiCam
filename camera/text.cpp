#include <fstream>
#include <mutex>

#include <libcamera/control_ids.h>
#include <libcamera/formats.h>
#include <libcamera/stream.h>

#include "core/rpicam_app.hpp"
#include "post_processing_stages/post_processing_stage.hpp"

#include "draw.hpp"

class PicamText : public PostProcessingStage
{
public:
	PicamText(RPiCamApp *app) : PostProcessingStage(app) {}
	char const *Name() const override { return "picam_text"; }
	void Read(boost::property_tree::ptree const &params) override
	{
		clock_ = params.get<std::string>("clock", "");
		slows_ = params.get<bool>("night", false);
		video_ = params.get<bool>("video", false);
	}
	void Configure() override
	{
		std::lock_guard<std::mutex> l(mutex_);
		stream_ = app_->GetMainStream();
		if (!stream_)
			return;
		info_ = app_->GetStreamInfo(stream_);
		if (info_.pixel_format != libcamera::formats::YUV420)
			stream_ = nullptr;
		else
			text_.prepare(info_.height);
		asked_ = counted_from_ = -1;
		count_ = fps_ = 0;
	}
	bool Process(CompletedRequestPtr &r) override
	{
		try {
			std::lock_guard<std::mutex> l(mutex_);
			if (stream_)
				write(*r);
		} catch (...) {
		}
		return false;
	}

private:
	void write(CompletedRequest &r)
	{
		const int64_t up = r.metadata.get(libcamera::controls::SensorTimestamp).value_or(0) / 1000000;
		if (first_ < 0)
			first_ = up;
		if (up / 1000 != asked_) {
			asked_ = up / 1000;
			if (counted_from_ >= 0 && up > counted_from_)
				fps_ = int(count_ * 1000.0 / (up - counted_from_) + 0.5);
			counted_from_ = up, count_ = 0;
			std::ifstream f(clock_);
			if (!(f >> offset_))
				offset_ = -1;
		}
		count_++;
		r.post_process_metadata.Get("motion_detect.result", moving_);
		if (slows_)
			night_ = night(r.metadata.get(libcamera::controls::FrameDuration).value_or(0) / 1e6, night_);
		std::string s = when(offset_ < 0 || !up ? -1 : offset_ + up);
		s += "  " + std::to_string(info_.width) + TIMES + std::to_string(info_.height);
		if (video_) {
			const std::string n = fps_ ? std::to_string(fps_) : "-";
			s += "  " + std::string(n.size() < 2, ' ') + n + " fps";
		}
		if (counts(moving_, up - first_))
			s += "  Movement";
		if (night_)
			s += "  Night mode " + std::to_string(night_);
		auto b = r.buffers.find(stream_);
		if (b == r.buffers.end())
			return;
		BufferWriteSync w(app_, b->second);
		if (!w.Get().empty())
			text_.draw({ w.Get()[0].data(), w.Get()[0].size(), info_.width, info_.height, info_.stride }, s);
	}
	std::string clock_;
	bool video_ = false, slows_ = false, moving_ = false;
	int night_ = 0, count_ = 0, fps_ = 0;
	int64_t first_ = -1, counted_from_ = -1, asked_ = -1, offset_ = -1;
	libcamera::Stream *stream_ = nullptr;
	StreamInfo info_;
	Text text_;
	std::mutex mutex_;
};

static PostProcessingStage *Create(RPiCamApp *app)
{
	return new PicamText(app);
}
static RegisterStage reg("picam_text", &Create);
