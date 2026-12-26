# raspberry pi

## 浏览器预览

保留目录结构，用浏览器打开 [按键页](index.html) 或 [画面与摇杆页](src/www/index.html)。点击“示例”可查看本地测试图和示例数值，再点一次退出。打开页面和使用示例均不会连接服务。

如需显示实际数据，填写你有权使用的完整 WebSocket 地址并点“连接”。各面板可独立断开。HTTPS 页面应使用 `wss://` 地址。

| 面板 | 原有数据格式 |
| --- | --- |
| 手柄按键 | 服务主动推送 JSON，`directions` 和 `right_buttons` 分别对应 Button 0–3 和 4–7 |
| 视频画面 | 每条二进制消息包含一帧 JPEG |
| 摇杆与肩键 | 连接后发送 `get_joystick_data`，每次收到回复后等 50 毫秒再请求。左右摇杆分别取 `left_stick` 和 `right_stick`，L1 / R1 取 RB / LB，L2 / R2 取 `triggers[1]` / `triggers[0]` |

收到有效视频帧后，可保存当前 JPEG 或点击“开始录制”。录像只包含本页收到的画面，不采集摄像头或麦克风。两帧之间保持上一张画面，不会额外向服务请求数据。停止后点击“下载录像”，下载完成再清除录像以开始下一段。刷新或离开页面会丢失未下载的录像。

窗口失焦、页面隐藏、视频断开或画面尺寸变化都会结束录制，返回页面不会自动续录。每段最长约 5 分钟，数据量达到约 100 MB 也会停止。浏览器不支持录像时仍可保存当前帧。

离线回归测试使用本地安装的 Playwright 和 Chromium。运行 `node --test test/web.test.cjs`，也可将 `BROWSER_CHANNEL` 设为 `chrome` 以使用已安装的 Chrome。测试只使用模拟的 WebSocket 和合成画面。

## 配置树莓派开机自启 websoket 服务

**连接蓝牙**

```sh
sudo apt update
sudo apt install -y bluetooth bluez blueman
sudo systemctl enable bluetooth
sudo systemctl start bluetooth
sudo bluetoothctl
power on
scan on
```

配对设备 `pair`
查看设备`devices`
查看特定设备的详细信息`info <DEVICE_MAC_ADDRESS>`

**完整步骤**

树莓派在虚拟环境运行 python

```sh
sudo apt update
sudo apt upgrade -y
sudo apt install -y python3-venv
python3 -m venv myenv  # 创建虚拟环境
source myenv/bin/activate  # 激活虚拟环境
pip install websockets pygame  # 安装所需的 Python 包
nano joystick_server.py  # 创建并编辑 Python 脚本文件
# 将你的代码粘贴到文件中，然后保存并退出
```

**添加服务器端代码**

```sh
mkdir project
nano /project/joystick_server.py
```

复制 `server.py` 代码

**编辑启动脚本**

```sh
nano ./home/ptsfdtz/project/start_joystick_server.sh
```

**启动脚本**

```sh
source /home/ptsfdtz/myenv/bin/activate
python /home/ptsfdtz/project/joystick_server.py
```

**1. 创建服务文件**

```sh
sudo nano /etc/systemd/system/joystick_server.service
```

**2. 编辑服务文件内容**

```sh
[Unit]
Description=Joystick Server
After=network.target

[Service]
User=ptsfdtz
Group=ptsfdtz
WorkingDirectory=/home/ptsfdtz/project
ExecStart=/bin/bash /home/ptsfdtz/project/start_joystick_server.sh
Restart=always

[Install]
WantedBy=multi-user.target
```

保存并关闭文件：在 nano 中按 Ctrl+X，然后按 Y 确认保存并按 Enter 退出。

**3. 确保 start_joystick_server.sh 可执行：**

```sh
chmod +x /home/ptsfdtz/project/start_joystick_server.sh
```

**4. 设置文件权限：**

```sh
sudo chmod 644 /etc/systemd/system/joystick_server.service
```

**5. 重新加载 systemd 管理器配置：**

```sh
sudo systemctl daemon-reload
```

**6. 启动服务：**

```sh
sudo systemctl start joystick_server.service
```

**7. 启用服务以便开机自启动：**

```sh
sudo systemctl enable joystick_server.service
```

**检查服务状态**：

```sh
sudo systemctl status joystick_server.service
```

配置树莓派摄像头使用`opencv`

通过 python 使用 opencv 库调用摄像头的时读取到空图像

![rpicam-apps](image/README/rpicam-apps.png)

测试摄像头是否能被读取

```sh
libcamera-jpeg -o test.jpg
```

```sh
vcgencmd get_camera
```

如果返回值是`supported=0 detected=0`则代表无法读取到硬件摄像头

解决方案：安装 `Raspicam` 摄像头库

```sh
cd ~
sudo apt install cmake gcc-aarch64-linux-gnu g++-aarch64-linux-gnu
git clone https://github.com/raspberrypi/userland
cd userland
./buildme --aarch64
sudo cp build/bin/* /bin/
```

修改 config.txt 文件

```sh
sudo nano /boot/config.txt
```

注释

```sh
#camera_auto_detect=1
#dtoverlay=vc4-kms-v3d
```

添加

```sh
dtoverlay=vc4-fkms-v3d
start_x=1
```
