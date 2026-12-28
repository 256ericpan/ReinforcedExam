#pragma once

#include <cstddef>
#include <cstdint>
#include <string>

#include "canvas.h"

// Embedded 1-bpp Chinese bitmap fonts generated from Noto Sans SC (OFL 1.1).
// See tools/gen_cjk_font.py and main/ui/fonts/OFL.txt.
struct CjkFont {
    uint16_t size = 0;          // em size; glyph box width and hanzi advance
    uint16_t glyph_height = 0;  // glyph box height incl. descent and guard row
    uint32_t count = 0;
    const uint8_t *data = nullptr;
    uint32_t codepoint_offset = 0;
    uint32_t advance_offset = 0;
    uint32_t bitmap_offset = 0;
    uint32_t glyph_bytes = 0;
};

const CjkFont &cjk_font_16();
const CjkFont &cjk_font_24();

struct WrappedText {
    int lines = 0;
    int height = 0;
    bool truncated = false;
};

struct TextMeasure {
    int lines = 0;
    bool truncated = false;
};

// Width in pixels of the first line (stops at '\n').
int text_width(const CjkFont &font, const std::string &text);

// Draws one line, clipping and adding an ellipsis when wider than max_width.
// Returns the x coordinate just after the drawn text.
int draw_text_line(Canvas &canvas, int x, int y, const CjkFont &font,
                   GrayLevel color, const std::string &text, int max_width,
                   bool ellipsis = true);

// Draws wrapped UTF-8 text. Returns the number of lines and height used.
// max_lines <= 0 means "no limit". line_height <= 0 uses font.size + 5.
WrappedText draw_text_wrapped(Canvas &canvas, int x, int y, int width,
                              const CjkFont &font, GrayLevel color,
                              const std::string &text, int max_lines,
                              int line_height = 0, bool ellipsis = true);

TextMeasure measure_text_wrapped(const CjkFont &font, const std::string &text,
                                 int width, int max_lines);

// Centres a single line inside [x, x + width). Returns nothing.
void draw_text_centered(Canvas &canvas, int x, int y, int width,
                        const CjkFont &font, GrayLevel color,
                        const std::string &text, int max_width = 10000);

// Centers vertically-ish: draws text top at y + (height - font.size)/2.
void draw_text_centered_box(Canvas &canvas, int x, int y, int width, int height,
                            const CjkFont &font, GrayLevel color,
                            const std::string &text);
