idf_component_register(
    SRCS
         # ReinforcedExam 强化考试智能体 application
         "main.cpp"
         "shifen_app.cpp"
         "shifen_time.cpp"
         "shifen_ui.cpp"
         "study_pack.cpp"
         "sticky_store.cpp"
         "sync_server.cpp"

         # Shared official infrastructure needed by the app
         "app/app_event.cpp"
         "board/board.cpp"
         "devices/sticky_buttons.cpp"
         "devices/sticky_charger.cpp"
         "devices/sticky_display.cpp"
         "devices/sticky_power.cpp"
         "devices/sticky_sht40.cpp"
         "devices/sticky_rtc.cpp"
         "devices/sticky_touch.cpp"
         "ui/canvas.cpp"
         "ui/font.cpp"
         "ui/cjk_font.cpp"
    INCLUDE_DIRS "." "app" "board" "devices" "ui"
    REQUIRES
         esp_driver_gpio
         esp_driver_i2c
         esp_driver_spi
         esp_hw_support
         esp_timer
         esp_psram
         button
         esp_partition
         esp_http_server
         esp_wifi
         esp_netif
         esp_event
         nvs_flash
         json
         seeed_epaper
         gt911
    EMBED_FILES "ui/cjk16.bin" "ui/cjk24.bin"
)
