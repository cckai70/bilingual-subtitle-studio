WhisperX 本地模型分层目录说明
====================================

本目录按 WhisperX 模型等级分文件夹管理，工作台会自动识别并加载对应目录中的模型权重：

- tiny/            (39M，~75MB，极快，适合 CPU 快速测试)
- base/            (74M，~145MB，很快)
- small/           (244M，~480MB，CPU 日常推荐)
- medium/          (769M，~1.5GB，高精度)
- large-v2/        (1.55B，~3.0GB，独立 GPU 推荐)
- large-v3/        (1.55B，~3.0GB，最高精度)
- large-v3-turbo/  (809M，~1.6GB，速度与精度均衡)
- align/           (Wav2Vec2 英文音素强制对齐模型缓存目录)

使用方式：
1. 在工作台右上角「WhisperX 模型管理」中点击一键下载，会自动下载到对应等级子目录；
2. 也可以手动将已下载的 CTranslate2 模型文件（包含 model.bin, config.json, tokenizer.json, vocabulary.txt）直接放入对应等级文件夹（如 medium/），实现 100% 离线加载。
