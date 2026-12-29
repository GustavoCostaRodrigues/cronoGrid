// Impede a abertura da janela de console em builds Release no Windows
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("Erro ao iniciar o ScheduleApp Desktop");
}
