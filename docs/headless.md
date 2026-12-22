# Run without a window

On a server with no desktop, start Whipster with `--headless`: no tray, no panel and no notifications, the bridge and the Router keep working. Nobody can click in the panel, so a request that would wait there is denied at once, unless the rules allow it (listed commands, pools that do not ask, remembered checks). Tools whose approvals are off in Whipster still ask in their own window. A pool where you decide about finished changes waits for you forever, so give it the lead agent as the decider. Connect the tools beforehand in the panel, on a desktop with the same user. You can also set up the Router in `~/.whipster/config.json`.

```sh
./Whipster.AppImage --headless --ozone-platform=headless
```

As a user service: `ExecStart=/opt/Whipster.AppImage --headless --ozone-platform=headless` with `Restart=on-failure` in `~/.config/systemd/user/whipster.service`, then `loginctl enable-linger` for that user.
