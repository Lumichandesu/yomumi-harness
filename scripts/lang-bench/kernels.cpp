// The same steps as kernels.rs, in C++, to compare the two languages on this harness's
// hot path. Both print one JSON line per step; `check` must agree between them.
//
// Build: g++ -O3 -std=c++20 kernels.cpp -lexpat -lcrypto -o kernels-cpp
// Usage: kernels-cpp REPORT [RUNS]
//        kernels-cpp --spawn RUNS PROGRAM [ARG...]   time starting a program to its exit
#include <algorithm>
#include <array>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iterator>
#include <map>
#include <string>
#include <vector>

#include <expat.h>
#include <fcntl.h>
#include <openssl/evp.h>
#include <spawn.h>
#include <sys/wait.h>

extern char** environ;

template <typename Run>
static void time_step(const char* step, const char* unit, size_t units, size_t runs, Run run) {
    std::vector<int64_t> ns;
    volatile uint64_t check = 0;
    for (size_t i = 0; i < runs; i++) {
        auto start = std::chrono::steady_clock::now();
        check = run();
        ns.push_back(std::chrono::duration_cast<std::chrono::nanoseconds>(std::chrono::steady_clock::now() - start).count());
    }
    std::sort(ns.begin(), ns.end());
    int64_t min = ns[0], median = ns[runs / 2];
    std::printf("{\"step\":\"%s\",\"check\":%llu,\"minNs\":%lld,\"medianNs\":%lld,\"unit\":\"%s\",\"minNsPerUnit\":%.4f,\"medianNsPerUnit\":%.4f}\n",
                step, (unsigned long long)check, (long long)min, (long long)median, unit, (double)min / units, (double)median / units);
}

// Counts `<testcase ` tags and adds up the bytes of each one's `name` value, with plain
// loops and no library search, so the two compilers get the same work.
static uint64_t scan(const unsigned char* raw, size_t len) {
    static const char TAG[] = "<testcase ";
    static const char NAME[] = " name=\"";
    const size_t tag = sizeof TAG - 1, name = sizeof NAME - 1;
    size_t i = 0;
    uint64_t sum = 0;
    while (i + tag <= len) {
        if (raw[i] == '<' && std::memcmp(raw + i, TAG, tag) == 0) {
            sum += 1ull << 32;
            size_t j = i + tag - 1;
            while (j + name <= len && raw[j] != '>') {
                if (std::memcmp(raw + j, NAME, name) == 0) {
                    size_t k = j + name;
                    while (k < len && raw[k] != '"') k++;
                    sum += k - j - name;
                    break;
                }
                j++;
            }
            i = j;
        }
        i++;
    }
    return sum;
}

// The same count through a C XML library: no tree, one callback per element.
static void XMLCALL start(void* user, const XML_Char* name, const XML_Char** atts) {
    if (std::strcmp(name, "testcase") != 0) return;
    auto* sum = static_cast<uint64_t*>(user);
    *sum += 1ull << 32;
    for (; *atts; atts += 2) {
        if (std::strcmp(atts[0], "name") == 0) {
            *sum += std::strlen(atts[1]);
            break;
        }
    }
}

static uint64_t stream(const std::string& raw) {
    XML_Parser parser = XML_ParserCreate(nullptr);
    uint64_t sum = 0;
    XML_SetUserData(parser, &sum);
    XML_SetStartElementHandler(parser, start);
    if (XML_Parse(parser, raw.data(), (int)raw.size(), 1) == XML_STATUS_ERROR) std::abort();
    XML_ParserFree(parser);
    return sum;
}

static uint64_t sha(const std::string& raw) {
    unsigned char digest[EVP_MAX_MD_SIZE];
    unsigned int size = 0;
    EVP_Digest(raw.data(), raw.size(), digest, &size, EVP_sha256(), nullptr);
    uint64_t first = 0;
    for (int i = 0; i < 8; i++) first = first << 8 | digest[i];
    return first;
}

// An ordered map with four-string keys, filled and walked, as failure clusters are.
static uint64_t map(size_t keys) {
    std::map<std::array<std::string, 4>, uint64_t> clusters;
    for (size_t i = 0; i < keys; i++) {
        std::array<std::string, 4> key = {
            "failure", "AssertionError",
            "expect(received).toBe(expected) " + std::to_string(i * 7919 % (keys / 4)),
            "examples/file-" + std::to_string(i % 50) + ".test.ts"};
        clusters[std::move(key)] += 1;
    }
    uint64_t sum = 0;
    for (const auto& [key, count] : clusters) sum += (key[2].size() + key[3].size()) * count;
    return sum;
}

static int spawn(size_t runs, char** program) {
    posix_spawn_file_actions_t quiet;
    posix_spawn_file_actions_init(&quiet);
    posix_spawn_file_actions_addopen(&quiet, 1, "/dev/null", O_WRONLY, 0);
    posix_spawn_file_actions_addopen(&quiet, 2, "/dev/null", O_WRONLY, 0);
    time_step("spawn", "start", 1, runs, [&] {
        pid_t child;
        int status = 0;
        if (posix_spawn(&child, program[0], &quiet, nullptr, program, environ) != 0) std::abort();
        waitpid(child, &status, 0);
        return (uint64_t)WEXITSTATUS(status);
    });
    return 0;
}

int main(int argc, char** argv) {
    if (argc >= 4 && std::strcmp(argv[1], "--spawn") == 0) return spawn(std::strtoull(argv[2], nullptr, 10), argv + 3);
    if (argc < 2) {
        std::fprintf(stderr, "usage: kernels-cpp REPORT [RUNS]\n");
        return 2;
    }
    size_t runs = argc > 2 ? std::strtoull(argv[2], nullptr, 10) : 31;
    std::ifstream file(argv[1], std::ios::binary);
    std::string raw((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
    time_step("scan", "byte", raw.size(), runs, [&] { return scan((const unsigned char*)raw.data(), raw.size()); });
    time_step("xml", "byte", raw.size(), runs, [&] { return stream(raw); });
    time_step("sha256", "byte", raw.size(), runs, [&] { return sha(raw); });
    time_step("map", "key", 20000, runs, [&] { return map(20000); });
    return 0;
}
