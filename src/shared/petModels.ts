export const petModels = [
  { name: "RF-DETR Small", repo: "open-noodle/rfdetr-small", revision: "2273529e3faaf306659186df6da4333bc2a763dc",
    path: "detection/model.onnx", file: "rf-detr-small-pets.onnx" },
  { name: "Open Noodle Pet Recognition Small", repo: "open-noodle/pet-recognition-small", revision: "9dd4c915be29a81b116b3e30eb996c59d0e7ede0",
    path: "recognition/model.onnx", file: "pet-recognition-small.onnx" }
] as const
