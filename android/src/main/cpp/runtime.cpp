#include <jni.h>
#include <node.h>
#include <node_buffer.h>
#include <cstdlib>
#include <string>

namespace {
// All calls into this binding run on the Java thread hosting Node's main loop.
thread_local JNIEnv* env;
thread_local jclass host;

using Args = v8::FunctionCallbackInfo<v8::Value>;

void ready(const Args& args) {
    const auto method = env->GetStaticMethodID(host, "ready", "(ILjava/lang/String;)V");
    v8::String::Utf8Value key(args.GetIsolate(), args[1]);
    auto text = env->NewStringUTF(*key);
    env->CallStaticVoidMethod(host, method, args[0].As<v8::Int32>()->Value(), text);
    env->DeleteLocalRef(text);
}

void changed(const Args&) {
    env->CallStaticVoidMethod(host, env->GetStaticMethodID(host, "changed", "()V"));
}

void cryptBytes(const Args& args) {
    auto isolate = args.GetIsolate();
    auto input = args[0];
    auto size = static_cast<jsize>(node::Buffer::Length(input));
    auto data = env->NewByteArray(size);
    env->SetByteArrayRegion(data, 0, size, reinterpret_cast<jbyte*>(node::Buffer::Data(input)));
    const auto method = env->GetStaticMethodID(host, "crypt", "([BZ)[B");
    auto output = static_cast<jbyteArray>(env->CallStaticObjectMethod(host, method, data, args[1]->IsTrue()));
    env->DeleteLocalRef(data);
    if (env->ExceptionCheck() || !output) {
        env->ExceptionClear();
        isolate->ThrowException(v8::Exception::Error(v8::String::NewFromUtf8Literal(isolate, "Keystore unavailable")));
        return;
    }
    const auto length = env->GetArrayLength(output);
    auto result = node::Buffer::New(isolate, length).ToLocalChecked();
    env->GetByteArrayRegion(output, 0, length, reinterpret_cast<jbyte*>(node::Buffer::Data(result)));
    env->DeleteLocalRef(output);
    args.GetReturnValue().Set(result);
}

void init(v8::Local<v8::Object> exports, v8::Local<v8::Value>, v8::Local<v8::Context>, void*) {
    NODE_SET_METHOD(exports, "ready", ready);
    NODE_SET_METHOD(exports, "changed", changed);
    NODE_SET_METHOD(exports, "crypt", cryptBytes);
}
NODE_MODULE_LINKED(moff, init)

std::string utf8(jstring text) {
    const char* raw = env->GetStringUTFChars(text, nullptr);
    std::string result(raw);
    env->ReleaseStringUTFChars(text, raw);
    return result;
}
}

extern "C" JNIEXPORT jint JNICALL Java_io_langya_moffmusic_RuntimeHost_start(
        JNIEnv* thread, jclass type, jstring script, jstring home, jstring cache) {
    env = thread;
    host = type;
    setenv("HOME", utf8(home).c_str(), 1);
    setenv("TMPDIR", utf8(cache).c_str(), 1);
    setenv("NODE_ENV", "production", 1);
    // libuv expects contiguous writable argument storage.
    std::string args("node\0", 5);
    args += utf8(script);
    char* argv[] = {args.data(), args.data() + 5, nullptr};
    return node::Start(2, argv);
}
