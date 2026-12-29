// ReinforcedExam 强化考试智能体 (Shifen Sticky) — reTerminal Sticky V1.0 firmware entry point.
// The original official dashboard sources remain in app/, pages/, devices/ and
// ui/ as reference/baseline but are not linked into this firmware.
#include "shifen_app.h"

extern "C" void app_main()
{
    shifen_app_start();
}
