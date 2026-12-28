#pragma once

// 拾分终端 application entry point: initializes board power, e-paper, touch,
// storage and the SoftAP HTTP API, then runs the input -> render -> refresh
// loop for the four-tab dashboard.
void shifen_app_start();
