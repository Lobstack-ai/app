// The iPhone app starts at `run` through `mobile_entry_point`; this `main` is
// only for `cargo check` and `tauri dev` on a computer.
fn main() {
    lobstack_mobile_lib::run()
}
